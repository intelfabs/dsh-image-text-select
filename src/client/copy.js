/**
 * Text normalization for OCR output and native selection copy.
 * Pure string functions are exported for unit tests.
 */

const CJK_CLASS = "\\u2e80-\\u2fff\\u3000-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef";
const CJK_CHAR = new RegExp(`[${CJK_CLASS}]`, "u");
const SPACE_BETWEEN_CJK = new RegExp(`([${CJK_CLASS}]) +(?=[${CJK_CLASS}])`, "g");
const SPACE_BEFORE_CJK_CLOSING = / +(?=[，。！？；：、）】》」』])/g;
const SPACE_AFTER_CJK_OPENING = /([（【《「『]) +/g;
// Curly quotes can be used by English text too; only normalize them when
// they are adjacent to a CJK character.
const SPACE_CJK_BEFORE_CURLY_OPEN = new RegExp(`([${CJK_CLASS}]) +(?=[“‘])`, "g");
const SPACE_CJK_AFTER_CURLY_OPEN = new RegExp(`([“‘]) +(?=[${CJK_CLASS}])`, "g");
const SPACE_CJK_BEFORE_CURLY_CLOSE = new RegExp(`([${CJK_CLASS}]) +(?=[”’])`, "g");
const SPACE_CJK_AFTER_CURLY_CLOSE = new RegExp(`([”’]) +(?=[${CJK_CLASS}])`, "g");

export function isCjkLike(char) {
  return typeof char === "string" && char.length > 0 && CJK_CHAR.test(char);
}

function firstChar(text) {
  return Array.from(String(text ?? ""))[0] ?? "";
}

function lastChar(text) {
  const chars = Array.from(String(text ?? ""));
  return chars[chars.length - 1] ?? "";
}

function isAsciiClosingPunctuation(char) {
  return /[.,;:!?%)\]}]/.test(char);
}

function isAsciiOpeningPunctuation(char) {
  return /[(\[{]/.test(char);
}

/**
 * Normalize one OCR line: trim, collapse accidental horizontal whitespace,
 * and remove spaces that only arise from CJK token segmentation. Existing
 * single spaces between CJK and Latin text remain. No words are corrected.
 */
export function normalizeOcrLine(text) {
  let value = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\t\f\v ]+/g, " ");
  value = value.trim();
  if (value === "") return "";
  // Two passes make overlapping triplets deterministic.
  value = value.replace(SPACE_BETWEEN_CJK, "$1").replace(SPACE_BETWEEN_CJK, "$1");
  value = value.replace(SPACE_BEFORE_CJK_CLOSING, "").replace(SPACE_AFTER_CJK_OPENING, "$1");
  value = value
    .replace(SPACE_CJK_BEFORE_CURLY_OPEN, "$1")
    .replace(SPACE_CJK_AFTER_CURLY_OPEN, "$1")
    .replace(SPACE_CJK_BEFORE_CURLY_CLOSE, "$1")
    .replace(SPACE_CJK_AFTER_CURLY_CLOSE, "$1");
  return value.replace(/ {2,}/g, " ").trim();
}

/**
 * Normalize arbitrary copied text while preserving the line breaks supplied
 * by the selection/OCR line structure.
 */
export function normalizeCopiedText(text) {
  const normalized = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ");
  const lines = normalized.split("\n").map((line) => normalizeOcrLine(line));
  while (lines.length > 0 && lines[0] === "") lines.shift();
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  // Collapse selection artifacts that produce several empty separator lines.
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

/**
 * Decide whether a single selectable space belongs before `current` when it
 * follows `previous` on the same OCR line. Geometry is in original pixels.
 *
 * @param {{text:string,bbox:number[]}} previous
 * @param {{text:string,bbox:number[]}} current
 * @param {boolean|undefined} [rawSpaceBefore] Whether the engine's own line
 *   text had whitespace at this word boundary. For CJK↔Latin boundaries this
 *   is more reliable than Tesseract's loose CJK word boxes; geometry remains
 *   a fallback when a raw word could not be aligned to the line text.
 */
export function shouldInsertSpace(previous, current, rawSpaceBefore) {
  if (!previous || !current) return false;
  const prevEnd = lastChar(previous.text);
  const curStart = firstChar(current.text);
  if (prevEnd === "" || curStart === "") return false;
  const rawKnown = typeof rawSpaceBefore === "boolean";
  if (isCjkLike(prevEnd) && isCjkLike(curStart)) return false;
  const mixedBoundary = isCjkLike(prevEnd) || isCjkLike(curStart);
  if (mixedBoundary) {
    // Latin/CJK boundary: preserve engine whitespace or a visibly larger OCR
    // gap. A tight boundary such as Hello世界 keeps no artificial space.
    let gapSpace = false;
    const prevBox = previous.bbox ?? [0, 0, 0, 0];
    const curBox = current.bbox ?? [0, 0, 0, 0];
    const gap = curBox[0] - prevBox[2];
    const prevHeight = Math.max(1, prevBox[3] - prevBox[1]);
    const curHeight = Math.max(1, curBox[3] - curBox[1]);
    const reference = Math.min(prevHeight, curHeight);
    gapSpace = gap > reference * 0.22;
    if (rawKnown) return rawSpaceBefore || gapSpace;
    return gapSpace;
  }

  if (isAsciiClosingPunctuation(curStart) || isAsciiOpeningPunctuation(prevEnd)) return false;
  // Do not inject spaces immediately around slashes/hyphens in identifiers.
  if (prevEnd === "/" || curStart === "/" || prevEnd === "_" || curStart === "_") return false;
  if (rawKnown) return rawSpaceBefore;
  return true;
}

/**
 * Copy text through the Clipboard API, with a temporary-textarea
 * execCommand fallback for insecure contexts or denied permissions.
 *
 * @returns {Promise<boolean>} whether a clipboard write appeared to succeed.
 */
export async function copyTextToClipboard(text, doc = globalThis.document, nav = globalThis.navigator) {
  const value = String(text ?? "");
  if (value === "") return false;
  try {
    if (nav?.clipboard && typeof nav.clipboard.writeText === "function") {
      await nav.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to the legacy path.
  }
  try {
    if (!doc || typeof doc.createElement !== "function" || !doc.body) return false;
    const area = doc.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.setAttribute("aria-hidden", "true");
    area.style.position = "fixed";
    area.style.left = "-10000px";
    area.style.top = "0";
    area.style.opacity = "0";
    area.style.pointerEvents = "none";
    doc.body.appendChild(area);
    let ok = false;
    try {
      area.focus({ preventScroll: true });
      area.select();
      area.setSelectionRange(0, value.length);
      ok = typeof doc.execCommand === "function" ? doc.execCommand("copy") === true : false;
    } finally {
      area.remove();
    }
    return ok;
  } catch {
    return false;
  }
}
