import { catchify } from "../logging/error";
import { dwarn } from "../logging/dlog";
import { forget_tracking_storage } from "./tracking_storage";

/**
 * The shopper's answer to analytics (statistics) cookies.
 * - `granted`: Depict may store its id and send tracking events.
 * - `refused`: the shopper said no, or withdrew a yes.
 * - `unanswered`: a consent banner is shown but the shopper has not answered yet.
 * - `unknown`: no supported consent tool was found and `set_analytics_consent` was not called.
 */
export type AnalyticsConsent = "granted" | "refused" | "unanswered" | "unknown";

type ConsentWindow = Window & {
  Cookiebot?: { consent?: { statistics?: boolean }; hasResponse?: boolean };
  OnetrustActiveGroups?: unknown;
  OneTrust?: { IsAlertBoxClosed?: () => boolean };
};

const TOOL_EVENTS = ["CookiebotOnConsentReady", "CookiebotOnAccept", "CookiebotOnDecline", "OneTrustGroupsUpdated"];

/** undefined until the merchant calls set_analytics_consent. */
let explicit_answer: boolean | null | undefined;
let answer: AnalyticsConsent = "unknown";
let kept_sends: (() => void)[] = [];
let listening = false;
let warned = false;

function detect(): AnalyticsConsent {
  if (explicit_answer === true) return "granted";
  if (explicit_answer === false) return "refused";
  const win = window as ConsentWindow;
  if (win.Cookiebot) {
    if (win.Cookiebot.consent?.statistics === true) return "granted";
    return win.Cookiebot.hasResponse === true ? "refused" : "unanswered";
  }
  if (typeof win.OnetrustActiveGroups === "string") {
    if (win.OnetrustActiveGroups.includes(",C0002,")) return "granted";
    return win.OneTrust?.IsAlertBoxClosed?.() === true ? "refused" : "unanswered";
  }
  return explicit_answer === null ? "unanswered" : "unknown";
}

function refresh(): AnalyticsConsent {
  if (typeof window === "undefined") return "unknown";
  if (!listening) {
    listening = true;
    for (const event of TOOL_EVENTS) window.addEventListener(event, refresh_on_event);
  }
  const next = detect();
  if (next === answer) return answer;
  answer = next;
  if (next === "refused" || next === "unanswered") forget_tracking_storage();
  if (next === "refused") kept_sends = [];
  if (next === "granted") {
    const sends = kept_sends;
    kept_sends = [];
    for (const send of sends) catchify(send)();
  }
  return answer;
}

const refresh_on_event = () => refresh();

/** The shopper's analytics answer right now. Checks the merchant's own answer and the page's consent tool every time it is called. */
export function get_analytics_consent(): AnalyticsConsent {
  return refresh();
}

/**
 * Tells Depict the shopper's answer to analytics cookies. Call it whenever the answer is known or changes.
 * Pass `true` when the shopper agreed, `false` when they refused or withdrew, and `null` while they have not answered yet.
 * Without this call Depict reads Cookiebot or OneTrust if one is on the page, and otherwise tracks nothing.
 */
export function set_analytics_consent(granted: boolean | null) {
  explicit_answer = granted;
  refresh();
}

/** Runs `send` now when granted; keeps it in page memory when unanswered or unknown; drops it when refused. */
export function when_analytics_consented(send: () => void) {
  const current = refresh();
  if (current === "granted") return send();
  if (current === "refused") return;
  if (current === "unknown" && !warned) {
    warned = true;
    dwarn(
      "[Depict] Tracking is waiting for analytics consent. No supported consent tool (Cookiebot, OneTrust) was found on this page and setAnalyticsConsent() has not been called, so no id is stored and no event is sent. Call setAnalyticsConsent(true) once the shopper has agreed, or at start-up if this store needs no consent."
    );
  }
  kept_sends.push(send);
}
