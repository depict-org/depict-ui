import { random_string } from "../utilities/random_string";
import { report } from "../logging/error";
import { Sentry } from "../logging/sentry_instance";
import { dlog } from "../logging/dlog";

// localStorage._dep_id is also read directly by the depict-purchase-tracking Shopify web pixel.
const ID_KEY = "_dep_id";
const CREATED_KEY = "_dep_id_created";
const ATTRIBUTION_PREFIX = "depict_attribution_";
/** 13 months: an id is replaced this long after it was created, however often the shopper returns. */
export const ID_MAX_AGE_MS = 395 * 24 * 60 * 60 * 1000;

function is_fresh(created: unknown) {
  const created_ms = Number(created);
  return created_ms > 0 && Date.now() - created_ms < ID_MAX_AGE_MS;
}

function read_cookies() {
  return document.cookie.split(";").reduce(
    (res, c) => {
      const [key, val] = c.trim().split("=").map(decodeURIComponent);
      return Object.assign(res, { [key]: val });
    },
    {} as Record<string, string | undefined>
  );
}

// Older versions wrote _dep_id without a path, so it may sit at any parent folder of the current page.
function expire_cookies() {
  const paths = ["/"];
  for (const folder of location.pathname.split("/").filter(Boolean)) {
    paths.push(paths.length === 1 ? `/${folder}` : `${paths[paths.length - 1]}/${folder}`);
  }
  for (const name of [ID_KEY, CREATED_KEY]) {
    for (const path of paths) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=${path}`;
  }
}

/** Depict's stored id, minted if missing, without a creation time, or older than 13 months. Call only when consent is granted. */
export function read_or_mint_stored_id(): string {
  let id = "";
  let localstorage_error: Error | undefined;
  let cookie_error: Error | undefined;
  try {
    id = localStorage[ID_KEY];
    if (!id || !is_fresh(localStorage[CREATED_KEY])) {
      id = random_string();
      localStorage[ID_KEY] = id;
      localStorage[CREATED_KEY] = String(Date.now());
    }
  } catch (e) {
    dlog("Can't use localStorage", e);
    localstorage_error = e;
    id = "";
  }
  if (!id) {
    try {
      const cookies = read_cookies();
      id = cookies[ID_KEY] || "";
      if (!id || !is_fresh(cookies[CREATED_KEY])) {
        const created = Date.now();
        const expires = new Date(created + ID_MAX_AGE_MS).toUTCString();
        expire_cookies();
        document.cookie = `${ID_KEY}=${random_string()}; expires=${expires}; path=/`;
        document.cookie = `${CREATED_KEY}=${created}; expires=${expires}; path=/`;
        id = read_cookies()[ID_KEY] || "";
      }
    } catch (e) {
      report(e, "warning");
      cookie_error = e;
    }
    Sentry.withScope(function (scope) {
      scope.setExtra("id", id);
      scope.setExtra("ls_error", localstorage_error);
      scope.setExtra("cookie_error", cookie_error);
      scope.setLevel("error");
      this.captureMessage(`${id ? "localStorage" : "cookie and localStorage"} failed to hold a value!`);
    });
  }
  return id || random_string();
}

/** Removes _dep_id, _dep_id_created (localStorage and cookies) and every depict_attribution_* key. */
export function forget_tracking_storage() {
  try {
    localStorage.removeItem(ID_KEY);
    localStorage.removeItem(CREATED_KEY);
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(ATTRIBUTION_PREFIX)) localStorage.removeItem(key);
    }
  } catch {}
  try {
    expire_cookies();
  } catch {}
}
