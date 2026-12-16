/**
 * Turns V4 product cards into the page-tool result every tool returns:
 * `{ order_meaning, products: [{ position, title, url, price, currency, compare_at?, in_stock, sizes_in_stock?, signals? }], next? }`.
 *
 * - At most 12 products, positions 1..n in the order the store gave them.
 * - The shopper's hard limits (a size in stock, a price cap, in stock at all) are applied before the list is trimmed.
 * - Signals are only what the API says: a `new` badge is "new_in", `best_seller` is "bestseller", a `sale` badge or a
 *   compare-at price above the price is "marked_down" (only the compare-at price when a size's own price is returned,
 *   since the card's badge is about the card's price). Nothing is inferred. V4 does not say whether a product is
 *   pinned, so the headless tools never claim it.
 * - Links are put on the page's own origin, whatever host the API's slug names.
 */
import type { Badge, Product, Variant } from "@depict-ai/v4-types";

/** The most products a tool returns. */
export const MAX_PRODUCTS = 12;

export type Signal = "new_in" | "bestseller" | "marked_down";

export interface ToolProduct {
  position: number;
  /** The id to pass to merchant_get_product and merchant_goes_with. */
  id: string;
  title: string;
  url: string;
  price: number;
  currency: string;
  compare_at?: number;
  in_stock: boolean;
  sizes_in_stock?: string[];
  signals?: Signal[];
}

export interface ToolResult {
  order_meaning: string;
  products: ToolProduct[];
  /** Pass back as `cursor` to read the next page in the same order. Absent on the last page. */
  next?: string;
}

/** The shopper's hard limits. */
export interface HardLimits {
  /** Only products with this size in stock (case and surrounding spaces ignored). */
  size?: string;
  /** Only products at or under this price, in the store's currency for the market. */
  maxPrice?: number;
  /** Leave out products not in stock. */
  inStockOnly?: boolean;
}

/** The page's own origin, without a trailing slash. */
export function pageOrigin(override?: string): string {
  if (override) return override.replace(/\/+$/, "");
  const origin = (globalThis as { location?: { origin?: string } }).location?.origin;
  if (!origin || origin === "null") throw new Error("The page tools need the page's own address to build links.");
  return origin;
}

/**
 * Joins a site-relative path to the page's origin. An absolute or protocol-relative value keeps only its path, query
 * and fragment, so a link never leaves the merchant's own domain.
 */
export function absoluteUrl(pathOrUrl: string, origin: string): string {
  const base = origin + "/";
  let parsed: URL;
  try {
    parsed = new URL(pathOrUrl.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(pathOrUrl) ? pathOrUrl : "/" + pathOrUrl, base);
  } catch {
    return origin + "/";
  }
  // A non-hierarchical value (`javascript:`, `mailto:`) has a path without a leading slash: keep the link on the origin.
  const path = parsed.pathname.startsWith("/") ? parsed.pathname : "/" + parsed.pathname;
  return origin + path + parsed.search + parsed.hash;
}

const normaliseSize = (size: string) => size.trim().toLowerCase();

/** The variants of the card's own colourway: those that name no other colourway. */
function ownVariants(product: Product): Variant[] {
  return product.variants.filter(variant => variant.group_id === undefined || variant.group_id === product.group_id);
}

/** The card's in-stock sizes in the store's order; undefined when its variants carry no size at all. */
export function sizesInStock(product: Product): string[] | undefined {
  const variants = ownVariants(product);
  if (!variants.some(variant => typeof variant.size === "string" && variant.size.trim())) return undefined;
  const sizes: string[] = [];
  for (const variant of variants) {
    if (variant.in_stock && typeof variant.size === "string" && variant.size.trim() && !sizes.includes(variant.size)) {
      sizes.push(variant.size);
    }
  }
  return sizes;
}

/** The in-stock variant in the requested size, if the card has one. */
function variantInSize(product: Product, size: string): Variant | undefined {
  const wanted = normaliseSize(size);
  return ownVariants(product).find(variant => variant.in_stock && typeof variant.size === "string" && normaliseSize(variant.size) === wanted);
}

/**
 * The signals V4 backs for this card at the price returned. `marked_down` follows that price: when a size's own variant
 * price was swapped in (`variantPrice`), the card-level `sale` badge says nothing about it, so only the variant's own
 * compare-at price above its amount counts.
 */
export function signalsOf(product: Product, price: { amount: number; compare_at?: number }, variantPrice = false): Signal[] {
  const badges = new Set<Badge>(Array.isArray(product.badges) ? product.badges : []);
  const signals: Signal[] = [];
  if (badges.has("new")) signals.push("new_in");
  if (badges.has("best_seller")) signals.push("bestseller");
  const belowCompareAt = typeof price.compare_at === "number" && price.compare_at > price.amount;
  if (belowCompareAt || (!variantPrice && badges.has("sale"))) signals.push("marked_down");
  return signals;
}

/** Whether the card meets the shopper's hard limits, and the price that applies (the size's own, when it has one). */
export function meetsLimits(product: Product, limits: HardLimits): { ok: boolean; price: Product["price"] } {
  let price = product.price;
  if (limits.inStockOnly && !product.in_stock) return { ok: false, price };
  if (limits.size !== undefined) {
    const variant = variantInSize(product, limits.size);
    if (!variant) return { ok: false, price };
    if (variant.price) price = variant.price;
  }
  if (limits.maxPrice !== undefined && !(price.amount <= limits.maxPrice)) return { ok: false, price };
  return { ok: true, price };
}

export function toToolProduct(product: Product, position: number, currency: string, origin: string, price: Product["price"] = product.price): ToolProduct {
  const item: ToolProduct = {
    position,
    id: product.group_id,
    title: product.title,
    url: absoluteUrl(product.slug, origin),
    price: price.amount,
    currency,
    in_stock: product.in_stock,
  };
  if (typeof price.compare_at === "number" && price.compare_at > price.amount) item.compare_at = price.compare_at;
  const sizes = sizesInStock(product);
  if (sizes) item.sizes_in_stock = sizes;
  const signals = signalsOf(product, price, price !== product.price);
  if (signals.length) item.signals = signals;
  return item;
}

/**
 * Keeps the cards that meet the limits, in the given order, then trims to `max` and numbers them 1..n. `consumed` is how
 * many input cards were looked at to fill the list, so a caller can resume right after the last one used.
 */
export function shapeProducts(
  cards: readonly Product[],
  options: { currency: string; origin: string; limits: HardLimits; max?: number; startAt?: number }
): { products: ToolProduct[]; consumed: number } {
  const max = options.max ?? MAX_PRODUCTS;
  const products: ToolProduct[] = [];
  let index = options.startAt ?? 0;
  for (; index < cards.length && products.length < max; index++) {
    const card = cards[index];
    const { ok, price } = meetsLimits(card, options.limits);
    if (ok) products.push(toToolProduct(card, products.length + 1, options.currency, options.origin, price));
  }
  return { products, consumed: index };
}

/** The sentence an order_meaning ends with, naming the limits applied. */
export function limitsSentence(limits: HardLimits, currency?: string): string {
  const parts: string[] = [];
  if (limits.size !== undefined) parts.push(`size ${limits.size.trim()} in stock`);
  else if (limits.inStockOnly) parts.push("in stock");
  if (limits.maxPrice !== undefined) parts.push(`priced at or under ${limits.maxPrice}${currency ? " " + currency : ""}`);
  return parts.length ? ` Only products ${parts.join(" and ")} are listed; the others are left out, not moved.` : "";
}

/** Reads the shopper's limits from tool arguments. Throws a plain message on a bad value. */
export function readLimits(args: { [key: string]: unknown }, inStockDefault: boolean): HardLimits {
  const limits: HardLimits = {};
  if (args.size !== undefined) {
    if (typeof args.size !== "string" || !args.size.trim()) throw new ArgumentError("size must be a non-empty text, such as \"M\" or \"38\".");
    limits.size = args.size;
  }
  if (args.max_price !== undefined) {
    const value = typeof args.max_price === "string" ? Number(args.max_price) : args.max_price;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new ArgumentError("max_price must be a positive number.");
    limits.maxPrice = value;
  }
  if (args.in_stock_only !== undefined && typeof args.in_stock_only !== "boolean") throw new ArgumentError("in_stock_only must be true or false.");
  limits.inStockOnly = args.in_stock_only === undefined ? inStockDefault : args.in_stock_only;
  return limits;
}

/** A problem with the agent's arguments; tools answer it with an invalid_arguments result. */
export class ArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArgumentError";
  }
}

// ---------------------------------------------------------------------------------------------
// Paging: `next` is opaque to agents. It holds V4's own cursor for the page it was read from, how far into that
// page the last returned product was, so the next call resumes after it with no product skipped or repeated, and how
// many products earlier answers returned, so positions carry on (13, 14, ...) instead of restarting at 1.
// ---------------------------------------------------------------------------------------------

export interface PagePosition {
  /** V4's cursor for the page to read; absent for the first page. */
  cursor?: string;
  /** How many cards of that page were already used. */
  offset: number;
  /** How many products earlier answers in this order returned; the next product is at position returned + 1. */
  returned: number;
}

/** The most products a chain of answers may number; a cursor claiming more is refused. */
const MAX_RETURNED = 100_000;

function toBase64Url(text: string): string {
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): string {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  return atob(padded);
}

export function encodeNext(position: PagePosition): string {
  const value = position.cursor === undefined ? { o: position.offset, n: position.returned } : { c: position.cursor, o: position.offset, n: position.returned };
  return toBase64Url(JSON.stringify(value));
}

export function decodeNext(token: unknown): PagePosition {
  if (token === undefined || token === null || token === "") return { offset: 0, returned: 0 };
  if (typeof token !== "string" || token.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(token)) {
    throw new ArgumentError("cursor must be the next value from an earlier answer of this tool.");
  }
  let value: unknown;
  try {
    value = JSON.parse(fromBase64Url(token));
  } catch {
    throw new ArgumentError("cursor must be the next value from an earlier answer of this tool.");
  }
  const { c, o, n } = (value ?? {}) as { c?: unknown; o?: unknown; n?: unknown };
  if (
    typeof o !== "number" ||
    !Number.isInteger(o) ||
    o < 0 ||
    o > 1000 ||
    typeof n !== "number" ||
    !Number.isInteger(n) ||
    n < 0 ||
    n > MAX_RETURNED ||
    (c !== undefined && (typeof c !== "string" || !/^[A-Za-z0-9_-]+$/.test(c)))
  ) {
    throw new ArgumentError("cursor must be the next value from an earlier answer of this tool.");
  }
  return c === undefined ? { offset: o, returned: n } : { cursor: c as string, offset: o, returned: n };
}
