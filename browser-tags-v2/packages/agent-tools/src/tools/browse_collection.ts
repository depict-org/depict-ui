import type { ListingNode } from "@depict-ai/v4-types";
import type { AgentToolDefinition } from "../core";
import { ArgumentError, decodeNext, limitsSentence, pageOrigin, readLimits, type ToolResult } from "../results";
import { fetchBrowse, fetchListingTree, type HeadlessToolsConfig } from "../v4";
import { CURSOR_PROPERTY, LIMIT_PROPERTIES, optionalText, pageSize, readInOrder, serverFilter, withArgumentErrors } from "./shared";

export const BROWSE_COLLECTION = "merchant_browse_collection";

/** Finds a listing by title in the tree, case and surrounding spaces ignored; the first in tree order wins. */
export function findListingByTitle(listings: readonly ListingNode[], title: string): ListingNode | undefined {
  const wanted = title.trim().toLowerCase();
  const stack = [...listings];
  while (stack.length) {
    const node = stack.shift()!;
    if (node.title.trim().toLowerCase() === wanted) return node;
    if (Array.isArray(node.children)) stack.unshift(...node.children);
  }
  return undefined;
}

export function browseCollectionTool(config: HeadlessToolsConfig): AgentToolDefinition {
  return {
    name: BROWSE_COLLECTION,
    title: "Browse a collection in the store's order",
    description: {
      a: "Lists the products of one of this store's collections in the order the store itself shows them, which the store's merchandisers set. Returns at most 12 products, each with its position, price, link and sizes in stock, and a sentence saying what the order means. Use merchant_list_collections to find a collection id.",
      b: "Returns a store collection exactly as the store ranks it on its own collection page: the merchandisers' order, position 1 first. At most 12 products with price, link and sizes in stock. Optional limits: a size that must be in stock and a maximum price.",
    },
    inputSchema: {
      type: "object",
      properties: {
        collection_id: { type: "string", description: "The collection's id, as merchant_list_collections returns it." },
        collection_title: { type: "string", description: "The collection's title, used when no id is given." },
        ...LIMIT_PROPERTIES,
        ...CURSOR_PROPERTY,
      },
      additionalProperties: false,
    },
    execute: withArgumentErrors(async (args, { signal }) => {
      const id = optionalText(args, "collection_id");
      const title = optionalText(args, "collection_title", 200);
      if (!id && !title) throw new ArgumentError("Give collection_id (from merchant_list_collections) or collection_title.");
      const limits = readLimits(args, true);
      const start = decodeNext(args.cursor);
      const origin = pageOrigin(config.origin);

      let listingId = id;
      if (!listingId) {
        const tree = await fetchListingTree(config, BROWSE_COLLECTION, undefined, signal);
        const found = findListingByTitle(Array.isArray(tree.listings) ? tree.listings : [], title!);
        if (!found) {
          const result: ToolResult = { order_meaning: `This store has no collection titled "${title}". Use merchant_list_collections to see its collections.`, products: [] };
          return result;
        }
        listingId = found.id;
      }

      const { products, first, currency, next } = await readInOrder(
        cursor =>
          fetchBrowse(
            config,
            BROWSE_COLLECTION,
            { listing: { id: listingId! }, filterBy: serverFilter(limits), include: ["listing"], cursor, limit: pageSize(limits) },
            signal
          ),
        start,
        { origin, limits }
      );
      const name = first.listing?.title ? `"${first.listing.title}"` : "this collection";
      const result: ToolResult = {
        order_meaning:
          `The products of ${name} in the order the store shows them on its own collection page, set by the store's merchandisers; position 1 is shown first.` +
          (start.offset || start.cursor ? " This page continues the same order from an earlier answer." : "") +
          limitsSentence(limits, currency),
        products,
        ...(next ? { next } : {}),
      };
      return result;
    }),
  };
}
