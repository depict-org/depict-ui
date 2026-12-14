import type { AgentToolDefinition } from "../core";
import { decodeNext, limitsSentence, pageOrigin, readLimits, type ToolResult } from "../results";
import { fetchBrowse, type HeadlessToolsConfig } from "../v4";
import { CURSOR_PROPERTY, LIMIT_PROPERTIES, pageSize, readInOrder, requiredText, serverFilter, withArgumentErrors } from "./shared";

export const SEARCH = "merchant_search";

export function searchTool(config: HeadlessToolsConfig): AgentToolDefinition {
  return {
    name: SEARCH,
    title: "Search the store",
    description: {
      a: "Searches this store's products with the store's own search, the same results a shopper gets in the search box. Returns at most 12 products in the store's search order, each with its position, price, link and sizes in stock, and a sentence saying what the order means.",
      b: "Runs the store's own product search and returns its results in the store's ranking: at most 12 products with position, price, link and sizes in stock. Optional limits: a size that must be in stock and a maximum price.",
    },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to search for, for example \"black wool coat\"." },
        ...LIMIT_PROPERTIES,
        ...CURSOR_PROPERTY,
      },
      required: ["query"],
      additionalProperties: false,
    },
    execute: withArgumentErrors(async (args, { signal }) => {
      const query = requiredText(args, "query", 500);
      const limits = readLimits(args, true);
      const start = decodeNext(args.cursor);
      const origin = pageOrigin(config.origin);
      const { products, first, currency, next } = await readInOrder(
        cursor => fetchBrowse(config, SEARCH, { query, filterBy: serverFilter(limits), include: [], cursor, limit: pageSize(limits) }, signal),
        start,
        { origin, limits }
      );
      const how =
        first.keyword_matched === false
          ? `No product matched the words of "${query}", so these are the store's products closest in meaning to it, most similar first.`
          : `The store's own search results for "${query}", in the order the store's search ranks them; position 1 ranks highest.`;
      const result: ToolResult = {
        order_meaning: how + (start.offset || start.cursor ? " This page continues the same order from an earlier answer." : "") + limitsSentence(limits, currency),
        products,
        ...(next ? { next } : {}),
      };
      return result;
    }),
  };
}
