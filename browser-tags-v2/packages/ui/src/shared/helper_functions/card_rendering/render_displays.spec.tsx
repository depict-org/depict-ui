import { expect, jest, test } from "@jest/globals";
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { key_displays, render_displays } from "./render_displays";

test("a kept card gets the new search result ID without rendering the shop's template again", () => {
  const [displays, setDisplays] = createSignal([
    { product_id: "shirt", search_result_id: "first-0" },
    { product_id: "hat", search_result_id: "first-1" },
  ]);
  const template = jest.fn(() => document.createElement("a"));
  const container = document.createElement("div");
  const dispose = render(
    () => render_displays({ displays_by_key_: key_displays(displays), product_card_template_: template }),
    container
  );
  try {
    const shirt = container.children[0];
    expect(shirt.getAttribute("data-search-result-id")).toBe("first-0");

    setDisplays([
      { product_id: "hat", search_result_id: "second-0" },
      { product_id: "shirt", search_result_id: "second-1" },
    ]);

    expect(container.children[1]).toBe(shirt);
    expect(template).toHaveBeenCalledTimes(2);
    expect(shirt.getAttribute("data-search-result-id")).toBe("second-1");
  } finally {
    dispose();
  }
});
