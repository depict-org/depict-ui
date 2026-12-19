import type { AgentToolDefinition } from "../core";
import { pageOrigin, toToolProduct, type ToolResult } from "../results";
import { fetchProducts, type HeadlessToolsConfig } from "../v4";
import { requiredText, withArgumentErrors } from "./shared";

export const GET_PRODUCT = "merchant_get_product";

export function getProductTool(config: HeadlessToolsConfig): AgentToolDefinition {
  return {
    name: GET_PRODUCT,
    title: "Get one product",
    description: {
      a: "Gets one product of this store by its id: title, price, link, whether it is in stock and which sizes are in stock in this market. Product ids come from the other tools of this store.",
      b: "Returns the current price, stock and in-stock sizes of one product of this store, with a link to its page. Pass the id another tool of this store returned.",
    },
    inputSchema: {
      type: "object",
      properties: {
        product_id: { type: "string", description: "The product's id, as another tool of this store returned it." },
      },
      required: ["product_id"],
      additionalProperties: false,
    },
    execute: withArgumentErrors(async (args, { signal }) => {
      const id = requiredText(args, "product_id");
      const origin = pageOrigin(config.origin);
      const response = await fetchProducts(config, GET_PRODUCT, [id], signal);
      const card = Array.isArray(response.products) ? response.products[0] : undefined;
      if (!card) {
        const missing: ToolResult = { order_meaning: `This store has no product with the id "${id}" in this market.`, products: [] };
        return missing;
      }
      const result: ToolResult = {
        order_meaning: "The one product asked for, with its current price and stock in this market.",
        products: [toToolProduct(card, 1, response.currency ?? "", origin)],
      };
      return result;
    }),
  };
}
