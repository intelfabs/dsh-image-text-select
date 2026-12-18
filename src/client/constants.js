/** Shared runtime and cache constants. All OCR happens in the browser. */

export const PLUGIN_NAME = "dsh-image-text-select";
export const VIEWER_ID = "dsh-image-text-select/viewer";
export const LOCALE_NAMESPACE = "imageTextSelect";
export const ASSET_ROUTE = "/_dsh-image-text-select/assets/";
export const ASSET_BASE_OVERRIDE_GLOBAL = "__DSH_IMAGE_TEXT_SELECT_ASSET_BASE__";
export const DEBUG_GLOBAL = "__DSH_IMAGE_TEXT_SELECT_DEBUG__";
export const DIAGNOSTICS_GLOBAL = "__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__";

export const OCR_ENGINE = "tesseract.js";
export const OCR_ENGINE_VERSION = "7.0.0";
export const OCR_SCHEMA_VERSION = 1;
export const OCR_LANGUAGES = "eng+chi_sim";
export const OCR_LANGUAGE_LIST = ["eng", "chi_sim"];
export const OCR_PREPROCESS_VERSION = "white-canvas-png-v1";
export const MAX_OCR_DIM = 2800;
export const MAX_SOURCE_PIXELS = 64_000_000;
export const OCR_CONFIG_VERSION = "oem1-default-then-psm3-preserve-empty-fallback-v1";
export const OCR_TIMEOUT_MS = 180_000;
export const OCR_TIMEOUT_TOUCH_MS = 300_000;
export const CACHE_LIMIT = 64;
export const NOISE_PUNCTUATION_CONFIDENCE = 60;

export const SUPPORTED_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "bmp"];
export const BINARY_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "bmp"];
export const MEDIA_TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  bmp: "image/bmp",
};

/** Resolve the fixed, plugin-owned asset route. A global override exists only for the test harness. */
export function resolveAssetBase(locationLike = globalThis.location, documentLike = globalThis.document, globalLike = globalThis) {
  const override = globalLike?.[ASSET_BASE_OVERRIDE_GLOBAL];
  if (typeof override === "string" && override.length > 0) {
    return override.endsWith("/") ? override : override + "/";
  }
  const base = documentLike?.baseURI || locationLike?.href || "http://127.0.0.1/";
  return new URL(ASSET_ROUTE, base).href;
}

export function isLikelyTouchDevice(nav = globalThis.navigator) {
  try {
    if (nav?.userAgentData?.mobile === true) return true;
    const ua = String(nav?.userAgent || "");
    return /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  } catch {
    return false;
  }
}

export function timeoutForDevice(nav = globalThis.navigator) {
  return isLikelyTouchDevice(nav) ? OCR_TIMEOUT_TOUCH_MS : OCR_TIMEOUT_MS;
}
