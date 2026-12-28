import { ReactElement } from "react";
import { SDKColsAtSize, SDKGridSpacing } from "@depict-ai/ui";

/**
 * Does nothing: renders nothing and makes no request. The backend it read from no longer exists.
 * @deprecated Will be removed in the next major version.
 */
export function LooksSliderOrGrid(_props: {
  gridSpacing?: SDKGridSpacing;
  columnsAtSize?: SDKColsAtSize;
  productId: string;
  imagePlaceholderAspectRatio?: number | string;
  title?: string;
  className?: string;
  /**
   * If provided, will render as grid instead of slider
   */
  gridOptions?: {
    maxRows?: number;
    viewMoreButton?: {
      text: string;
      startRows?: number;
      rowsPerClick?: number;
    };
  };
}): ReactElement | null {
  return null;
}
