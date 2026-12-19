import type { ContextResponse } from "@depict-ai/v4-types";
import type { AgentToolDefinition } from "../core";
import { limitsSentence, pageOrigin, readLimits, shapeProducts, type ToolResult } from "../results";
import { fetchContext, fetchRecommendations, type HeadlessToolsConfig, read } from "../v4";
import { LIMIT_PROPERTIES, pageSize, requiredText, withArgumentErrors } from "./shared";

export const GOES_WITH = "merchant_goes_with";

/** Surface names that read as pairings, preferred over look-alikes when a store has both. */
const PAIRING_NAME = /cross|together|look|complete|pair|goes|outfit|match/i;

/**
 * The recommendation surface to read: one that takes a product anchor, a pairing-like one first, else the first the
 * store lists. Undefined when the store has none.
 */
export function pickRecommendationType(types: ContextResponse["recommendation_types"]): string | undefined {
  const anchored = (Array.isArray(types) ? types : []).filter(
    entry => typeof entry?.type === "string" && entry.type && Array.isArray(entry.inputs) && entry.inputs.includes("anchor")
  );
  return (anchored.find(entry => PAIRING_NAME.test(entry.type)) ?? anchored[0])?.type;
}

export function goesWithTool(config: HeadlessToolsConfig): AgentToolDefinition {
  /** The store's surfaces, read once per merchant while the page lives; a failed read is not kept. */
  const surfaces = new Map<string, Promise<string | undefined>>();
  const surfaceFor = (signal?: AbortSignal) => {
    const merchant = read(config.merchant);
    let surface = surfaces.get(merchant);
    if (!surface) {
      surface = fetchContext(config, GOES_WITH, signal).then(context => pickRecommendationType(context.recommendation_types));
      surface.catch(() => surfaces.delete(merchant));
      surfaces.set(merchant, surface);
    }
    return surface;
  };

  return {
    name: GOES_WITH,
    title: "Products the store recommends with a product",
    description: {
      a: "Lists the products this store recommends together with one of its products, from the store's own recommendations, in the store's order. Returns at most 12 products, each with its position, price, link and sizes in stock, and a sentence saying what the order means.",
      b: "Returns the store's own recommendations for a product (what it pairs with or offers instead), ranked as the store ranks them: at most 12 products with price, link and sizes in stock. Optional limits: a size that must be in stock and a maximum price.",
    },
    inputSchema: {
      type: "object",
      properties: {
        product_id: { type: "string", description: "The product's id, as another tool of this store returned it." },
        ...LIMIT_PROPERTIES,
      },
      required: ["product_id"],
      additionalProperties: false,
    },
    execute: withArgumentErrors(async (args, { signal }) => {
      const productId = requiredText(args, "product_id");
      const limits = readLimits(args, true);
      const origin = pageOrigin(config.origin);
      const type = await surfaceFor(signal);
      if (!type) {
        const none: ToolResult = { order_meaning: "This store has no product recommendations that agents can read.", products: [] };
        return none;
      }
      const response = await fetchRecommendations(config, GOES_WITH, { type, productId, limit: pageSize(limits) }, signal);
      const anchor = response.used_inputs?.anchor;
      const anchored = anchor !== undefined;
      // The product itself is never its own recommendation, whether the agent named it by product or variant id.
      const own = new Set([productId, ...(anchor ? [anchor.id] : [])]);
      const cards = (Array.isArray(response.products) ? response.products : []).filter(card => !own.has(card.group_id));
      const { products } = shapeProducts(cards, { currency: response.currency ?? "", origin, limits });
      const result: ToolResult = {
        order_meaning: anchored
          ? `The store's own "${type}" recommendations for this product, in the order the store's recommendations rank them; position 1 ranks highest.` +
            limitsSentence(limits, response.currency)
          : `The store could not find the product "${productId}", so it has no recommendations for it.`,
        products: anchored ? products : [],
      };
      return result;
    }),
  };
}
