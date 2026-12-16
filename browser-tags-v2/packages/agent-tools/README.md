# Depict agent tools

Registers Depict's read-only shopping tools with browsers that support page tools (WebMCP).
Does nothing in browsers without support, and nothing unless the merchant's settings switch it on.

`src/core.ts` is framework-free and self-contained. The depict monorepo copies it verbatim to
`theme-static/src/agentTools/core.ts`; change it here first.

## The five headless tools

Each reads Depict's native V4 API (`https://api.depict.ai/v4/{merchant}/...`) for the store's merchant, market and
locale, and sends the `x-depict-agent-tool: <tool name>` header on every call so the edge can log it as a tool call.

| Tool | Reads |
|---|---|
| `merchant_list_collections` | `/listings` (the listing tree) |
| `merchant_browse_collection` | `/browse?listing=` (the listing in the merchant's order) |
| `merchant_search` | `/browse?query=` (the store's search) |
| `merchant_get_product` | `/products?ids=` |
| `merchant_goes_with` | `/context` (which surfaces take a product), then `/recommendations?anchor=product:` |

Every tool answers `{ order_meaning, products: [{ position, id, title, url, price, currency, compare_at?, in_stock,
sizes_in_stock?, signals? }], next? }`:

- at most 12 products in the order the store gave them, positions counted from the first page (a page reached with `next` continues the numbering, so its first product can be position 13);
- `order_meaning` says in plain words what that order is;
- the shopper's limits (a size in stock, a maximum price, in stock at all) are applied before the list is trimmed;
- `signals` are only what V4 says: `new_in`, `bestseller`, `marked_down` (V4 does not say whether a product is pinned);
- links are put on the page's own origin.

`merchant_list_collections` lists collections, so its `products` is empty and its answer has `collections`.

## Switching it on

Settings are `{ enabled: boolean, tools?: string[], wording?: "a" | "b" }`. Anything but `enabled: true` is off: no
registration, no API call, no origin-trial tag.

- Tracking client: `new DPC(merchant, { market, agentTools: { enabled: true } })`.
- UI SDK: the `agentTools` option of `DepictSearch` and `DepictCategory`; js-ui also re-exports `startAgentTools`.
- Standalone script, for stores that load neither:

  ```html
  <script src=".../standalone.js" async data-merchant="your-merchant" data-market="se" data-locale="sv-SE"
    data-agent-tools='{"enabled":true}'></script>
  ```

The set registers once per page however many carriers ask.

## Standalone build and test page

`yarn build:standalone` builds `dist/modern/standalone.js`. Set `DEPICT_AGENT_TOOLS_ORIGIN_TRIAL_TOKEN` to inline a Chrome
origin-trial token (empty by default); with one, the script adds `<meta http-equiv="origin-trial">` before it registers.

`test-page/index.html` loads only that script (the plan's W1 check). Serve the package folder and open
`test-page/?merchant=<merchant>&market=<market>`; add `&fake=1` for a stand-in page-tools API that lists the
registrations and lets you call each tool by hand.

This package is private and not in the release workflow: nothing here is published.
