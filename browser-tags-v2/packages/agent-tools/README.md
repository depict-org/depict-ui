# Depict agent tools

Registers Depict's read-only shopping tools with browsers that support page tools (WebMCP).
Does nothing in browsers without support, and nothing unless the merchant's settings switch it on.

`src/core.ts` is framework-free and self-contained. The depict monorepo copies it verbatim to
`theme-static/src/agentTools/core.ts`; change it here first.
