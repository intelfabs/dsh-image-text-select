/** Pure copy builder for the missing-language pop-out (English/Simplified Chinese). */
import { LANGUAGE_UI_DICTIONARIES } from "./language-ui-copy.js";

export const LANGUAGE_OFFER_HOLD_MS = 13_000;

function interpolate(text, params) {
  let result = String(text ?? "");
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      result = result.replaceAll(`{${name}}`, String(value));
    }
  }
  return result;
}

export function formatPackMegabytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "?";
  return (value / (1024 * 1024)).toFixed(1);
}

export function resolveOfferLanguageName(code, fallback, t) {
  const key = `offerLanguage_${code}`;
  if (typeof t === "function") {
    const value = t(key);
    if (typeof value === "string" && value !== "" && value !== key) return value;
  }
  return typeof fallback === "string" && fallback !== "" ? fallback : String(code ?? "");
}

export function buildLanguageOfferCopy(offer, suppliedT) {
  const t = typeof suppliedT === "function"
    ? suppliedT
    : (key, params) => interpolate(LANGUAGE_UI_DICTIONARIES.en[key] ?? key, params);
  const language = resolveOfferLanguageName(offer?.code, offer?.displayName, t);
  const params = { language, size: formatPackMegabytes(offer?.bytes) };
  return {
    language,
    params,
    text: interpolate(t("offerToastText", params), params),
    accept: interpolate(t("offerAccept", params), params),
    notNow: interpolate(t("offerNotNow", params), params),
    decline: interpolate(t("offerDecline", params), params),
  };
}
