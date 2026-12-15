import type { BrowseResponse } from "@depict-ai/v4-types";
import type { AgentToolDefinition, AgentToolErrorResult, ToolArguments } from "../core";
import {
  ArgumentError,
  encodeNext,
  type HardLimits,
  MAX_PRODUCTS,
  type PagePosition,
  shapeProducts,
  type ToolProduct,
} from "../results";
import type { HeadlessToolsConfig } from "../v4";

/** The JSON Schema pieces several tools share. */
export const LIMIT_PROPERTIES = {
  size: {
    type: "string",
    description: "Only list products that have this size in stock, for example \"M\" or \"38\".",
  },
  max_price: {
    type: "number",
    exclusiveMinimum: 0,
    description: "Only list products priced at or under this amount, in the store's currency for this market.",
  },
  in_stock_only: {
    type: "boolean",
    description: "Leave out products that are out of stock. Defaults to true.",
  },
} as const;

export const CURSOR_PROPERTY = {
  cursor: {
    type: "string",
    description: "The next value from an earlier answer of this tool, to read the following products in the same order.",
  },
} as const;

/** Runs a tool body, turning an argument problem into an invalid_arguments result instead of a failure. */
export function withArgumentErrors(run: AgentToolDefinition["execute"]): AgentToolDefinition["execute"] {
  return async (args: ToolArguments, context) => {
    try {
      return await run(args, context);
    } catch (error) {
      if (error instanceof ArgumentError) {
        const result: AgentToolErrorResult = { error: "invalid_arguments", message: error.message };
        return result;
      }
      throw error;
    }
  };
}

export function optionalText(args: ToolArguments, key: string, maxLength = 500): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) {
    throw new ArgumentError(`${key} must be a non-empty text of at most ${maxLength} characters.`);
  }
  return value.trim();
}

export function requiredText(args: ToolArguments, key: string, maxLength = 500): string {
  const value = optionalText(args, key, maxLength);
  if (value === undefined) throw new ArgumentError(`${key} is required.`);
  return value;
}

/**
 * The V4 `filter_by` for the limits V4 can apply itself (reserved fields every store has). Sizes are checked here, and
 * so is the price cap when a size is asked for, because a size can be priced differently from the card V4 filters on.
 */
export function serverFilter(limits: HardLimits): string | undefined {
  const clauses: string[] = [];
  if (limits.inStockOnly || limits.size !== undefined) clauses.push("in_stock:=true");
  if (limits.maxPrice !== undefined && limits.size === undefined) clauses.push(`price:<=${limits.maxPrice}`);
  return clauses.length ? clauses.join(" && ") : undefined;
}

/** The most V4 pages one call reads to fill its list when the limits leave many products out. */
export const MAX_PAGES_PER_CALL = 3;

/**
 * Reads V4 browse pages from `start` until 12 products meet the limits, the listing ends, or MAX_PAGES_PER_CALL pages
 * were read. Returns the products numbered on from the ones earlier answers returned (1..n on the first page, 13.. on
 * the next), the first response (for the listing header and search flags) and the position to resume from.
 */
export async function readInOrder(
  fetchPage: (cursor: string | undefined) => Promise<BrowseResponse>,
  start: PagePosition,
  options: { origin: string; limits: HardLimits }
): Promise<{ products: ToolProduct[]; first: BrowseResponse; currency?: string; next?: string }> {
  const products: ToolProduct[] = [];
  let position = start;
  let first: BrowseResponse | undefined;
  let currency: string | undefined;
  let next: PagePosition | undefined;
  for (let page = 1; ; page++) {
    const response = await fetchPage(position.cursor);
    first ??= response;
    currency = response.currency ?? currency;
    const cards = Array.isArray(response.products) ? response.products : [];
    const shaped = shapeProducts(cards, {
      currency: currency ?? "",
      origin: options.origin,
      limits: options.limits,
      max: MAX_PRODUCTS - products.length,
      startAt: position.offset,
    });
    products.push(...shaped.products);
    if (products.length >= MAX_PRODUCTS) {
      if (shaped.consumed < cards.length) next = { cursor: position.cursor, offset: shaped.consumed, returned: 0 };
      else if (response.cursor) next = { cursor: response.cursor, offset: 0, returned: 0 };
      break;
    }
    if (!response.cursor) break;
    position = { cursor: response.cursor, offset: 0, returned: 0 };
    if (page >= MAX_PAGES_PER_CALL) {
      next = position;
      break;
    }
  }
  products.forEach((product, index) => (product.position = start.returned + index + 1));
  const resume = next ? encodeNext({ ...next, returned: start.returned + products.length }) : undefined;
  return { products, first: first!, currency, ...(resume ? { next: resume } : {}) };
}

/** The order_meaning sentence for a page that continues an earlier answer; empty on the first page. */
export function continuationSentence(start: PagePosition): string {
  if (!start.offset && !start.cursor && !start.returned) return "";
  return ` This page continues the same order from an earlier answer, so its first product is at position ${start.returned + 1}.`;
}

/** How many cards to ask V4 for per page: more when sizes are checked here, since V4 cannot filter them. */
export function pageSize(limits: HardLimits): number {
  return limits.size !== undefined ? 100 : 48;
}

export type ToolFactory = (config: HeadlessToolsConfig) => AgentToolDefinition;
