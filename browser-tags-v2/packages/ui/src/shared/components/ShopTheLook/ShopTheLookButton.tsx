import { Display } from "@depict-ai/utilishared";
import { JSX } from "solid-js";
import { OnNavigation } from "../../helper_functions/pseudo_router";
import { ProductCardTemplate } from "../../types";

type ShopTheLookButtonProps<T extends Display> = {
  onNavigation: OnNavigation;
  productId: string;
  merchant: string;
  market: string;
  locale: string;
  imageAspectRatio: number;
  productCardTemplate: ProductCardTemplate<T>;
  buttonAttributes?: JSX.ButtonHTMLAttributes<HTMLButtonElement>;
};

/**
 * Does nothing: renders nothing and makes no request. The backend it needs does not exist.
 * @deprecated Will be removed in the next major version.
 */
export function ShopTheLookButton<T extends Display>(_props: ShopTheLookButtonProps<T>): JSX.Element {
  return null;
}
