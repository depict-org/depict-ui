import type { AgentToolDefinition } from "../core";
import type { HeadlessToolsConfig } from "../v4";
import { browseCollectionTool } from "./browse_collection";
import { getProductTool } from "./get_product";
import { goesWithTool } from "./goes_with";
import { listCollectionsTool } from "./list_collections";
import { searchTool } from "./search";

/**
 * The five headless page tools over the V4 API, in the order they are registered (Chrome's guidance for a headless
 * store is the whole set or none). Every V4 call they make carries the x-depict-agent-tool header.
 */
export function createHeadlessTools(config: HeadlessToolsConfig): AgentToolDefinition[] {
  return [
    listCollectionsTool(config),
    browseCollectionTool(config),
    searchTool(config),
    getProductTool(config),
    goesWithTool(config),
  ];
}

export { browseCollectionTool, getProductTool, goesWithTool, listCollectionsTool, searchTool };
