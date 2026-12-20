/**
 * Pure, renderer-local language-detection policy.
 *
 * Tesseract OSD is deliberately conservative in v1: only high-confidence
 * Korean/Hangul, Cyrillic, and Japanese/kana script results map to a missing
 * catalog pack. Han-only output is ambiguous because chi_sim is bundled, and
 * Latin-script languages cannot be separated by OSD, so both produce no offer.
 */

export const DETECTABLE_LANGUAGE_CODES = Object.freeze(["jpn", "kor", "rus"]);
export const OCR_POOR_CONFIDENCE_THRESHOLD = 70;
export const OCR_MIN_TOKENS_FOR_DETECTION = 1;
/**
 * Tesseract's OSD `script_confidence` is an unnormalized engine score rather
 * than a probability. Fixture calibration puts confident Japanese/Korean/
 * Cyrillic runs above 0.5 while ambiguous Han output stays below it.
 */
export const OSD_MIN_SCRIPT_CONFIDENCE = 0.5;

const SCRIPT_TO_LANGUAGE = Object.freeze({
  korean: "kor",
  hangul: "kor",
  cyrillic: "rus",
  russian: "rus",
  japanese: "jpn",
  kana: "jpn",
  hiragana: "jpn",
  katakana: "jpn",
});

export function normalizeDetectedScript(script) {
  if (typeof script !== "string") return "";
  return script.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

/**
 * Map a Tesseract `detect()` data object to a catalog code, or null.
 * Failures, null output, unknown scripts, and low confidence never offer.
 */
export function mapDetectedScript(result, options = {}) {
  const minConfidence = Number.isFinite(options.minConfidence)
    ? options.minConfidence
    : OSD_MIN_SCRIPT_CONFIDENCE;
  if (!result || typeof result !== "object") return null;
  const script = normalizeDetectedScript(result.script);
  if (script === "") return null;
  const code = SCRIPT_TO_LANGUAGE[script];
  if (!code) return null;
  const confidence = Number(result.script_confidence);
  if (!Number.isFinite(confidence) || confidence < minConfidence) return null;
  return code;
}

/** Summarize whether the first automatic OCR pass was trustworthy enough. */
export function measureOcrQuality(result) {
  const tokens = Array.isArray(result?.tokens) ? result.tokens : [];
  const confidences = tokens
    .map((token) => Number(token?.confidence))
    .filter((value) => Number.isFinite(value))
    .map((value) => Math.max(0, Math.min(100, value)));
  const meanConfidence = confidences.length > 0
    ? confidences.reduce((sum, value) => sum + value, 0) / confidences.length
    : 0;
  const lowConfidenceCount = confidences.filter((value) => value < 60).length;
  return {
    tokenCount: tokens.length,
    meanConfidence,
    lowConfidenceRatio: confidences.length > 0 ? lowConfidenceCount / confidences.length : 0,
  };
}

/**
 * A clean result with no recovered tokens (for example a genuinely blank
 * image) is not treated as poor OCR. Detection is reserved for a pass that
 * produced text but with low mean confidence.
 */
export function isPoorOcrResult(result, options = {}) {
  const minTokens = Number.isFinite(options.minTokens)
    ? options.minTokens
    : OCR_MIN_TOKENS_FOR_DETECTION;
  const confidenceThreshold = Number.isFinite(options.meanConfidenceThreshold)
    ? options.meanConfidenceThreshold
    : OCR_POOR_CONFIDENCE_THRESHOLD;
  const quality = measureOcrQuality(result);
  if (quality.tokenCount < minTokens) return false;
  return quality.meanConfidence < confidenceThreshold;
}

export function languageOfferDecisionKey({ hash, languageFingerprint, code } = {}) {
  if (
    typeof hash !== "string" || hash === "" ||
    typeof languageFingerprint !== "string" || languageFingerprint === "" ||
    typeof code !== "string" || code === ""
  ) {
    return "";
  }
  return `${hash}|${languageFingerprint}|${code}`;
}
