import { catchify, get_analytics_consent, set_analytics_consent } from "@depict-ai/utilishared/latest";
import { createSignal, Show } from "solid-js";

/**
 * The page's own consent answer, as a shopper's banner would give it. The answer lives in page memory only, so every
 * page load starts without consent: no session id is sent until someone presses the button.
 */
export function AnalyticsConsentControl() {
  const [allowed, setAllowed] = createSignal(get_analytics_consent() === "granted");
  const answer = (granted: boolean) =>
    catchify(() => {
      set_analytics_consent(granted);
      setAllowed(get_analytics_consent() === "granted");
    });

  return (
    <div class="depict plp analytics_consent">
      <Show
        when={allowed()}
        fallback={
          <button class="minor" onClick={answer(true)}>
            Allow analytics
          </button>
        }
      >
        <span>Analytics allowed</span>
        <button class="minor" onClick={answer(false)}>
          Stop analytics
        </button>
      </Show>
    </div>
  );
}
