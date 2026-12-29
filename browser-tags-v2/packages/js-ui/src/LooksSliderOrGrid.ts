import {
  LooksSliderOrGrid as SDKLooksSliderOrGrid,
  DisplayTransformers,
  ModernDisplayWithPageUrl,
  SDKColsAtSize,
  SDKGridSpacing,
} from "@depict-ai/ui";
import { ModernDisplay } from "@depict-ai/utilishared";
import { type JSX } from "solid-js";
import { plp_shared_i18n } from "@depict-ai/ui/locales";

/**
 * Does nothing: returns an empty, hidden element and makes no request. The backend it read from no longer exists.
 * @deprecated Will be removed in the next major version.
 */
export function LooksSliderOrGrid(_options: {
  gridSpacing?: SDKGridSpacing;
  columnsAtSize?: SDKColsAtSize;
  /**
   * The id of the product to show looks for
   */
  productId: string;
  merchant: string;
  market: string;
  /**
   * The locale to use for the backend requests, a string containing the locale name (for example "en"). Check the dropdown on demo.depict.ai for the available locales.
   */
  backendLocale: string;
  /**
   * Aspect ratio of the placeholder for the main (outfit) image.
   */
  imagePlaceholderAspectRatio?: number | string;
  title?: JSX.Element;
  class?: string;
  /**
   * Display transformers to apply when fetching looks.
   */
  displayTransformers?: DisplayTransformers<ModernDisplay, ModernDisplayWithPageUrl<ModernDisplay>>;
  /**
   * If provided, will render as grid instead of slider
   */
  gridOptions?: {
    viewMoreButton?: {
      text: string;
      startRows?: number;
      rowsPerClick?: number;
    };
    maxRows?: number;
  };
  /**
   * Price formatting object for formatting the prices in the looks cards.
   */
  priceFormatting: plp_shared_i18n["price_formatting_"];
  imageResizer?: (url: string, width: number) => string;
}): HTMLElement {
  // Through ui, whose server build works without a document. It reads no props.
  return SDKLooksSliderOrGrid({} as Parameters<typeof SDKLooksSliderOrGrid>[0]);
}
