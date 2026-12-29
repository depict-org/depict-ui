import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { SDKLooksSliderOrGrid } from "./LooksSliderOrGrid";
import { ShopTheLookButton } from "../shared/components/ShopTheLook/ShopTheLookButton";

describe("exports kept only so existing imports compile", () => {
  const original_fetch = globalThis.fetch;
  const fetch_mock = jest.fn<typeof fetch>();
  beforeEach(() => void (globalThis.fetch = fetch_mock));
  afterEach(() => void (globalThis.fetch = original_fetch));

  it("LooksSliderOrGrid returns an empty hidden element that can be appended, and requests nothing", () => {
    const element = SDKLooksSliderOrGrid({
      gridSpacing_: "2%",
      columnsAtSize_: [[4]],
      productId_: "p1",
      merchant_: "m",
      market_: "se",
      locale_: "sv_SE",
      imagePlaceholderAspectRatio_: 0.75,
      priceFormatting_: {
        pre_: "",
        post_: "",
        decimal_places_delimiter_: ".",
        thousands_delimiter_: " ",
        places_after_comma_: 0,
      },
    });
    document.body.append(element);
    expect(element.childNodes).toHaveLength(0);
    expect(element.style.display).toBe("none");
    expect(fetch_mock).not.toHaveBeenCalled();
  });

  it("ShopTheLookButton renders nothing and requests nothing", () => {
    const rendered = ShopTheLookButton({
      onNavigation: () => {},
      productId: "p1",
      merchant: "m",
      market: "se",
      locale: "sv_SE",
      imageAspectRatio: 1,
      productCardTemplate: () => null,
    });
    expect(rendered).toBeNull();
    expect(fetch_mock).not.toHaveBeenCalled();
  });
});
