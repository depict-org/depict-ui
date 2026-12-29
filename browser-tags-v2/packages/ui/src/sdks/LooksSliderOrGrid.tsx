/** @jsxImportSource solid-js */
import { ModernDisplay } from "@depict-ai/utilishared";
import { Accessor, JSX } from "solid-js";
import { SDKGridSpacing } from "../shared/types";
import { SDKColsAtSize } from "../shared/helper_functions/cols_at_size_transformer/cols_at_size_transformer";
import { plp_shared_i18n } from "../locales";
import { DisplayTransformers, ModernDisplayWithPageUrl } from "../shared/display_transformer_types";
import { OnNavigation } from "../shared/helper_functions/pseudo_router";

/**
 * Does nothing: returns an empty, hidden element and makes no request. The backend it read from no longer exists.
 * @deprecated Will be removed in the next major version.
 */
export function SDKLooksSliderOrGrid(_props: {
  gridSpacing_: SDKGridSpacing;
  columnsAtSize_: SDKColsAtSize;
  productId_: string;
  merchant_: string;
  market_: string;
  locale_: string;
  imagePlaceholderAspectRatio_: number | string;
  title_?: JSX.Element;
  class_?: string;
  FavoriteButton_?: (props: { display_: Accessor<ModernDisplay | null | undefined> }) => JSX.Element;
  NoResultsFallback_?: () => JSX.Element;
  displayTransformers_?: DisplayTransformers<ModernDisplay, ModernDisplayWithPageUrl<ModernDisplay>>;
  /**
   * If provided, will render as grid instead of slider
   */
  gridOptions_?: {
    view_more_button?: {
      text: string;
      start_rows?: number;
      rows_per_click?: number;
    };
    max_rows?: number;
  };
  onNavigation_?: OnNavigation; // <- reactive
  priceFormatting_: plp_shared_i18n["price_formatting_"]; // <- reactive
  imageResizer_?: (url: string, width: number) => string;
}): HTMLDivElement {
  // An element and not null, since callers append what they get. JSX, since there is no document in the server build.
  return (<div style={{ display: "none" }} />) as HTMLDivElement;
}
