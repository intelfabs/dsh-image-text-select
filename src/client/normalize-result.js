/**
 * Convert Tesseract.js v7 `blocks` JSON into the stable, engine-independent
 * NormalizedResult contract consumed by the overlay, copy logic, and cache.
 */
import { clipTokenVertical, scaleBox } from "./geometry.js";
import { isCjkLike, normalizeOcrLine, shouldInsertSpace } from "./copy.js";
import {
  NOISE_PUNCTUATION_CONFIDENCE,
  OCR_ENGINE,
  OCR_ENGINE_VERSION,
  OCR_SCHEMA_VERSION,
} from "./constants.js";

function cleanTokenText(text) {
  return String(text ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/[\r\n\t]+/g, " ")
    .trim();
}

function confidenceOf(value, fallback = 0) {
  const number = Number(value);
  if (!Number.isFinite(number)) return Math.max(0, Math.min(100, fallback));
  return Math.max(0, Math.min(100, number));
}

function hasLetterOrNumber(text) {
  return /[\p{L}\p{N}]/u.test(text);
}

function isPureCjkSymbol(text) {
  const chars = Array.from(text);
  return chars.length > 0 && chars.every((char) => isCjkLike(char));
}

/**
 * Tesseract chi_sim commonly emits multi-character word tokens such as “文字”.
 * Symbols provide tighter per-character boxes and let a native selection pick
 * individual Chinese characters without artificial spaces. Only split when the
 * word's symbols are entirely CJK/full-width and reconstruct the word exactly.
 */
function expandWord(rawWord, rawSpaceBefore) {
  const wordText = cleanTokenText(rawWord.text);
  const symbols = Array.isArray(rawWord.symbols) ? rawWord.symbols : [];
  if (symbols.length <= 1 || /\s/.test(wordText)) {
    return [{ source: rawWord, text: wordText, rawSpaceBefore }];
  }
  const parts = symbols.map((symbol) => ({ source: symbol, text: cleanTokenText(symbol.text) }));
  if (parts.some((part) => part.text === "" || !isPureCjkSymbol(part.text))) {
    return [{ source: rawWord, text: wordText, rawSpaceBefore }];
  }
  if (parts.map((part) => part.text).join("") !== wordText) {
    return [{ source: rawWord, text: wordText, rawSpaceBefore }];
  }
  return parts.map((part, index) => ({
    ...part,
    rawSpaceBefore: index === 0 ? rawSpaceBefore : false,
  }));
}

/**
 * Align raw engine words with the engine's line text to recover which word
 * boundaries actually carried whitespace. Chinese multi-character words are
 * split by spaces in line.text (e.g. "支 持" for word "支持"), so alignment
 * skips whitespace inside a word. Returns booleans or undefined entries when
 * alignment fails; undefined lets geometry rules take over.
 */
function wordSpaceFlags(rawLine) {
  const words = Array.isArray(rawLine?.words) ? rawLine.words : [];
  const flags = new Array(words.length).fill(undefined);
  const text = String(rawLine?.text ?? "").replace(/\r?\n/g, " ");
  if (text.trim() === "" || words.length === 0) return flags;
  let position = 0;
  let sawPrevious = false;
  for (let index = 0; index < words.length; index += 1) {
    const target = cleanTokenText(words[index]?.text).replace(/\s+/g, "");
    let whitespace = false;
    while (position < text.length && /\s/.test(text[position])) {
      whitespace = true;
      position += 1;
    }
    if (!sawPrevious) flags[index] = false;
    else flags[index] = whitespace;
    if (target === "") {
      sawPrevious = true;
      continue;
    }
    let matched = 0;
    while (position < text.length && matched < target.length) {
      const char = text[position];
      if (/\s/.test(char)) {
        position += 1;
        continue;
      }
      if (char !== target[matched]) break;
      matched += 1;
      position += 1;
    }
    if (matched < target.length) {
      // The remaining order is still trustworthy only if the engine's raw
      // text matches its own words exactly. Fall back to geometry otherwise.
      for (let rest = index; rest < words.length; rest += 1) flags[rest] = undefined;
      return flags;
    }
    sawPrevious = true;
  }
  return flags;
}

/**
 * @param {object} rawData Tesseract v7 `data` returned with `{ blocks: true }`.
 * @param {object} meta Source, OCR input dimensions, engine and language info.
 * @returns {object} NormalizedResult (schemaVersion 1).
 */
export function normalizeTesseractResult(rawData, meta) {
  const data = rawData ?? {};
  const frame = {
    ocrWidth: meta.ocrWidth,
    ocrHeight: meta.ocrHeight,
    originalWidth: meta.width,
    originalHeight: meta.height,
  };
  const languages = Array.isArray(meta.languages) ? [...meta.languages] : ["eng", "chi_sim"];
  const lines = [];
  const tokens = [];

  for (const block of Array.isArray(data.blocks) ? data.blocks : []) {
    for (const paragraph of Array.isArray(block?.paragraphs) ? block.paragraphs : []) {
      for (const rawLine of Array.isArray(paragraph?.lines) ? paragraph.lines : []) {
        const lineBox = rawLine?.bbox;
        const rawWords = Array.isArray(rawLine?.words) ? rawLine.words : [];
        const rawSpaces = wordSpaceFlags(rawLine);
        const candidates = [];
        for (let wordIndex = 0; wordIndex < rawWords.length; wordIndex += 1) {
          const rawWord = rawWords[wordIndex];
          for (const part of expandWord(rawWord, rawSpaces[wordIndex])) {
            const confidence = confidenceOf(part.source?.confidence, rawWord?.confidence);
            const text = part.text;
            if (text === "") continue;
            // Tesseract can hallucinate a punctuation-only glyph on non-text
            // shapes. Drop only low-confidence pure noise; never discard
            // recognized letters, numbers, or any confident token.
            if (!hasLetterOrNumber(text) && confidence < NOISE_PUNCTUATION_CONFIDENCE) continue;
            const clipped = clipTokenVertical(part.source?.bbox, lineBox);
            const bbox = scaleBox(clipped, frame);
            if (bbox === null) continue;
            candidates.push({ text, bbox, confidence, rawSpaceBefore: part.rawSpaceBefore });
          }
        }
        if (candidates.length === 0) continue;

        const lineId = `l${lines.length}`;
        const lineTokenIds = [];
        let previous = null;
        let builtLineText = "";
        for (const candidate of candidates) {
          const id = `t${tokens.length}`;
          const token = {
            id,
            lineId,
            order: tokens.length,
            text: candidate.text,
            bbox: candidate.bbox,
            confidence: candidate.confidence,
            spaceBefore: previous === null ? false : shouldInsertSpace(previous, candidate, candidate.rawSpaceBefore),
          };
          tokens.push(token);
          lineTokenIds.push(id);
          if (token.spaceBefore) builtLineText += " ";
          builtLineText += token.text;
          previous = token;
        }
        // Always rebuild from retained tokens so filtered noise and token
        // spacing can never leak into Copy all or the normalized line text.
        const lineText = normalizeOcrLine(builtLineText);
        if (lineText !== "") {
          lines.push({
            id: lineId,
            text: lineText,
            bbox: scaleBox(lineBox, frame) ?? [
              Math.min(...candidates.map((c) => c.bbox[0])),
              Math.min(...candidates.map((c) => c.bbox[1])),
              Math.max(...candidates.map((c) => c.bbox[2])),
              Math.max(...candidates.map((c) => c.bbox[3])),
            ],
            tokenIds: lineTokenIds,
          });
        } else {
          // Extremely defensive: tokens without a usable line label are not
          // actionable and would produce an empty selectable line.
          for (const id of lineTokenIds) tokens.pop();
          continue;
        }
      }
    }
  }

  // Re-index token orders/ids in case an anomalous empty line was discarded.
  // Normal inputs are already contiguous; this keeps the public invariant.
  if (tokens.some((token, index) => token.order !== index || token.id !== `t${index}`)) {
    const oldToNew = new Map();
    const remapped = tokens.map((token, index) => {
      oldToNew.set(token.id, `t${index}`);
      return { ...token, id: `t${index}`, order: index };
    });
    for (const line of lines) line.tokenIds = line.tokenIds.map((id) => oldToNew.get(id)).filter(Boolean);
    tokens.length = 0;
    tokens.push(...remapped);
  }

  const rawConfidence = Number(data.confidence);
  const confidence = Number.isFinite(rawConfidence)
    ? Math.max(0, Math.min(100, rawConfidence))
    : tokens.length > 0
      ? tokens.reduce((sum, token) => sum + token.confidence, 0) / tokens.length
      : 0;

  return {
    schemaVersion: OCR_SCHEMA_VERSION,
    engine: OCR_ENGINE,
    engineVersion: meta.engineVersion ?? OCR_ENGINE_VERSION,
    languages,
    ...(typeof meta.modelFingerprint === "string" && meta.modelFingerprint !== ""
      ? { languageFingerprint: meta.modelFingerprint }
      : {}),
    source: {
      hash: meta.hash,
      mime: meta.mime,
      width: meta.width,
      height: meta.height,
    },
    ocrInput: {
      width: meta.ocrWidth,
      height: meta.ocrHeight,
      scaleX: meta.ocrWidth > 0 ? meta.width / meta.ocrWidth : 1,
      scaleY: meta.ocrHeight > 0 ? meta.height / meta.ocrHeight : 1,
    },
    confidence,
    lines,
    tokens,
    text: lines.map((line) => line.text).join("\n"),
  };
}

/** Check the minimal shape of a cached value before trusting it. */
export function isValidNormalizedResult(value) {
  if (!value || typeof value !== "object") return false;
  if (value.schemaVersion !== OCR_SCHEMA_VERSION) return false;
  if (!Array.isArray(value.lines) || !Array.isArray(value.tokens)) return false;
  if (typeof value.text !== "string") return false;
  if (!value.source || typeof value.source.hash !== "string") return false;
  return value.tokens.every(
    (token) =>
      token &&
      typeof token.id === "string" &&
      typeof token.text === "string" &&
      Array.isArray(token.bbox) &&
      token.bbox.length === 4 &&
      token.bbox.every((n) => Number.isFinite(n)),
  );
}

/**
 * Extract a best-effort rough accuracy metric against an expected transcript.
 * This is deliberately simple (character-level Levenshtein) for VERIFY.md,
 * not a substitute for manual alignment inspection.
 */
export function characterErrorRate(actual, expected) {
  const a = Array.from(String(actual ?? "").replace(/\s+/g, ""));
  const b = Array.from(String(expected ?? "").replace(/\s+/g, ""));
  if (b.length === 0) return a.length === 0 ? 0 : 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, substitution);
    }
    previous = current;
  }
  return previous[b.length] / b.length;
}
