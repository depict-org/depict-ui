/** @jest-environment node */
import { describe, expect, it } from "@jest/globals";
import { join } from "path";

const { transformFileSync } = require("@babel/core");
const { renderToString } = require("solid-js/web");

/** Load a component compiled as in the published "node" build. Babel-jest compiles for the browser. */
function load_for_server(file: string) {
  const { code } = transformFileSync(join(__dirname, file), {
    babelrc: false,
    configFile: false,
    presets: [
      ["@babel/preset-env", { targets: { node: "current" }, modules: "commonjs" }],
      ["solid", { generate: "ssr", hydratable: true }],
      "@babel/preset-typescript",
    ],
  });
  const module = { exports: {} as Record<string, (props: object) => unknown> };
  new Function("module", "exports", "require", code)(module, module.exports, require);
  return module.exports;
}

describe("the deprecated exports in the server build", () => {
  it("LooksSliderOrGrid renders an empty hidden element without a document", () => {
    expect(typeof document).toBe("undefined");
    const { SDKLooksSliderOrGrid } = load_for_server("LooksSliderOrGrid.tsx");
    expect(renderToString(() => SDKLooksSliderOrGrid({}))).toMatch(/^<div[^>]* style="display:none"><\/div>$/);
  });

  it("ShopTheLookButton renders nothing", () => {
    const { ShopTheLookButton } = load_for_server("../shared/components/ShopTheLook/ShopTheLookButton.tsx");
    expect(renderToString(() => ShopTheLookButton({}))).toBe("");
  });
});
