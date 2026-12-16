import type { ListingNode } from "@depict-ai/v4-types";
import type { AgentToolDefinition } from "../core";
import { absoluteUrl, ArgumentError, pageOrigin, type ToolResult } from "../results";
import { fetchListingTree, type HeadlessToolsConfig } from "../v4";
import { optionalText, withArgumentErrors } from "./shared";

export const LIST_COLLECTIONS = "merchant_list_collections";

/** The most collections one answer lists; `next` reads the rest. */
export const MAX_COLLECTIONS = 50;

export interface ToolCollection {
  position: number;
  /** Pass to merchant_browse_collection as collection_id. */
  id: string;
  title: string;
  type: string;
  /** Titles of the parent collections, top first; absent for a top-level one. */
  parents?: string[];
  url?: string;
}

export interface CollectionsResult extends ToolResult {
  collections: ToolCollection[];
}

/** The tree flattened depth first, parents before their children, in the order the store gives it. */
export function flattenListings(listings: readonly ListingNode[]): { node: ListingNode; parents: string[] }[] {
  const flat: { node: ListingNode; parents: string[] }[] = [];
  const walk = (nodes: readonly ListingNode[], parents: string[]) => {
    for (const node of nodes) {
      if (!node || typeof node.id !== "string" || typeof node.title !== "string") continue;
      flat.push({ node, parents });
      if (Array.isArray(node.children) && node.children.length) walk(node.children, [...parents, node.title]);
    }
  };
  walk(listings, []);
  return flat;
}

function readOffset(cursor: unknown): number {
  if (cursor === undefined || cursor === null || cursor === "") return 0;
  const offset = typeof cursor === "string" && /^[0-9]{1,5}$/.test(cursor) ? Number(cursor) : NaN;
  if (!Number.isInteger(offset)) throw new ArgumentError("cursor must be the next value from an earlier answer of this tool.");
  return offset;
}

export function listCollectionsTool(config: HeadlessToolsConfig): AgentToolDefinition {
  return {
    name: LIST_COLLECTIONS,
    title: "List the store's collections",
    description: {
      a: "Lists this store's collections (categories, campaigns, brands) with their ids, titles and links, in the store's own order. Pass an id to merchant_browse_collection to see its products in the store's order.",
      b: "Returns the collections of this store in the store's own order, nested collections after their parent, each with an id for merchant_browse_collection, a title and a link.",
    },
    inputSchema: {
      type: "object",
      properties: {
        type: {
          type: "string",
          description: "Only collections of this type, for example \"category\", \"campaign\" or \"brand\".",
        },
        cursor: { type: "string", description: "The next value from an earlier answer of this tool, to read more collections." },
      },
      additionalProperties: false,
    },
    execute: withArgumentErrors(async (args, { signal }) => {
      const type = optionalText(args, "type", 64);
      if (type !== undefined && !/^[a-z_]+$/.test(type)) throw new ArgumentError("type must be a collection type such as \"category\".");
      const offset = readOffset(args.cursor);
      const origin = pageOrigin(config.origin);
      const tree = await fetchListingTree(config, LIST_COLLECTIONS, type ? [type] : undefined, signal);
      const flat = flattenListings(Array.isArray(tree.listings) ? tree.listings : []);
      const page = flat.slice(offset, offset + MAX_COLLECTIONS);
      const collections = page.map(({ node, parents }, index) => {
        const collection: ToolCollection = { position: offset + index + 1, id: node.id, title: node.title, type: String(node.type) };
        if (parents.length) collection.parents = parents;
        if (typeof node.slug === "string" && node.slug) collection.url = absoluteUrl(node.slug, origin);
        return collection;
      });
      const end = offset + page.length;
      const result: CollectionsResult = {
        order_meaning:
          "The store's collections in its own order (the order the store pins them in, then by title), each nested collection right after its parent. This lists collections, not products, so products is empty; merchant_browse_collection lists a collection's products.",
        products: [],
        collections,
        ...(end < flat.length ? { next: String(end) } : {}),
      };
      return result;
    }),
  };
}
