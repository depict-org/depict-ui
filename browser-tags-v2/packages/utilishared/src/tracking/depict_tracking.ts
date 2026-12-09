import { noisy_depict_payload, send_depict } from "./depict_transmission";
import { catchify as c } from "../logging/error";
import { get_analytics_consent } from "./analytics_consent";
import { read_or_mint_stored_id } from "./tracking_storage";

let custom_session_id_fn: (() => string) | undefined;

/**
 * The shopper's id for tracking. Returns "server" on the server and "" unless analytics consent is granted.
 * Otherwise returns the id from the function set with `set_session_id_fn`, or Depict's own stored id.
 */
export function get_session_id(): string {
  if (typeof document === "undefined") return "server";
  if (get_analytics_consent() !== "granted") return "";
  return custom_session_id_fn?.() || read_or_mint_stored_id();
}

/**
 * Makes `get_session_id` use your own id, for example one your email tool already knows. The function is called only
 * when analytics consent is granted. When it returns an empty value, Depict's own id is used.
 */
export const set_session_id_fn = /*@__PURE__*/ c((newfn: () => string) => {
  custom_session_id_fn = newfn;
});

/** The id to send with a content request: `merchant_session_id` if given, else `get_session_id()`. "" unless analytics consent is granted. */
export function consented_session_id(merchant_session_id?: string | null): string {
  if (get_analytics_consent() !== "granted") return "";
  return merchant_session_id || get_session_id();
}

export type TrackingEventContextData = {
  session_id: string;
  url: string;
  document_width: number;
  document_referrer: string;
};
export const get_tracking_event_context_data = /*@__PURE__*/ (): TrackingEventContextData => {
  return {
    session_id: get_session_id(),
    url: document.location.href,
    document_width: window.innerWidth,
    document_referrer: document?.referrer,
  };
};
/**
 * Sends a depict tracking event with prefilled data
 */
export const depict_prefilled = /*@__PURE__*/ c((vars: noisy_depict_payload[0], use_ws?: boolean) => {
  if (process.env.DEPICT === "false") {
    return;
  }
  const payload = [
    {
      ...get_tracking_event_context_data(),
      // Compatability mapping - TODO: refactor & remove
      tenant: vars?.TENANT,
      market: vars?.MARKET,
      entity_price: vars?.sale_price,
      ...vars,
    },
  ];
  return send_depict(payload, use_ws);
});

export const depict_click = /*@__PURE__*/ c((vars: noisy_depict_payload[0]) => {
  if (process.env.DEPICT === "false") {
    return;
  }
  return depict_prefilled({ ...vars, type: "click" });
});

export const depict_add_to_cart = /*@__PURE__*/ c((vars: noisy_depict_payload[0]) => {
  if (process.env.DEPICT === "false") {
    return;
  }
  return depict_prefilled({
    ...vars,
    type: "add_to_cart",
  });
});

export function get_cookie(cookie_name: string): string | undefined {
  // https://stackoverflow.com/a/25490531
  return document.cookie.match("(^|;)\\s*" + cookie_name + "\\s*=\\s*([^;]+)")?.pop() || "";
}
