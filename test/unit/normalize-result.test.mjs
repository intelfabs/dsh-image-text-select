import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeTesseractResult, characterErrorRate } from "../../src/client/normalize-result.js";

const rawEn = JSON.parse(readFileSync(new URL("../fixtures/raw-demo-en.json", import.meta.url), "utf8"));
const expectedEn = readFileSync(new URL("../fixtures/demo_screenshot.png.txt", import.meta.url), "utf8")
  .replace(/\r\n?/g, "\n")
  .trim();

function meta(overrides = {}) {
  return {
    hash: "cafebabe",
    mime: "image/png",
    width: 1180,
    height: 520,
    ocrWidth: 1180,
    ocrHeight: 520,
    languages: ["eng", "chi_sim"],
    engineVersion: "7.0.0",
    ...overrides,
  };
}

test("captured Tesseract v7 raw output normalizes to the stable contract", () => {
  const result = normalizeTesseractResult(rawEn, meta());
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.engine, "tesseract.js");
  assert.equal(result.engineVersion, "7.0.0");
  assert.deepEqual(result.languages, ["eng", "chi_sim"]);
  assert.deepEqual(result.source, { hash: "cafebabe", mime: "image/png", width: 1180, height: 520 });
  assert.deepEqual(result.ocrInput, { width: 1180, height: 520, scaleX: 1, scaleY: 1 });
  assert.ok(result.confidence > 90);
  assert.equal(result.text, expectedEn);
  assert.equal(result.text.split("\n").length, 5);
  assert.ok(result.tokens.length >= 40);
  assert.ok(result.lines.every((line) => line.tokenIds.length > 0));
  const tokens = result.tokens;
  assert.deepEqual(tokens.map((token) => token.order), tokens.map((_, i) => i));
  assert.ok(tokens.every((token, i) => token.id === `t${i}`));
  assert.ok(tokens.every((token) => token.bbox.length === 4 && token.bbox[2] > token.bbox[0] && token.bbox[3] > token.bbox[1]));
  assert.equal(tokens[0].text, "Image");
  assert.equal(tokens[0].spaceBefore, false);
  assert.equal(tokens[1].text, "Text");
  assert.equal(tokens[1].spaceBefore, true);
  const ctrl = tokens.find((token) => token.text === "Ctrl+C");
  assert.ok(ctrl, "punctuation-bearing IDs stay attached to one token");
  assert.equal(ctrl.spaceBefore, true);
  assert.equal(result.text, result.lines.map((line) => line.text).join("\n"));
});

test("the captured sample matches its expected transcript exactly (CER 0)", () => {
  const result = normalizeTesseractResult(rawEn, meta());
  assert.equal(characterErrorRate(result.text, expectedEn), 0);
});

test("downscaled OCR boxes map to original pixels using separate axis factors", () => {
  const result = normalizeTesseractResult(rawEn, meta({
    width: 2360,
    height: 1040,
    ocrWidth: 1180,
    ocrHeight: 520,
  }));
  assert.equal(result.ocrInput.scaleX, 2);
  assert.equal(result.ocrInput.scaleY, 2);
  assert.deepEqual(result.tokens[0].bbox, [112, 118, 416, 220]);
  assert.equal(result.source.width, 2360);
});

function cjkRaw() {
  return {
    confidence: 91.5,
    blocks: [{
      paragraphs: [{
        lines: [{
          bbox: { x0: 10, y0: 10, x1: 96, y1: 32 },
          text: "文字 选择 。\n",
          words: [
            {
              text: "文字",
              confidence: 93,
              bbox: { x0: 10, y0: 8, x1: 44, y1: 40 },
              symbols: [
                { text: "文", confidence: 94, bbox: { x0: 10, y0: 8, x1: 27, y1: 40 } },
                { text: "字", confidence: 92, bbox: { x0: 27, y0: 12, x1: 44, y1: 32 } },
              ],
            },
            {
              text: "选择",
              confidence: 95,
              bbox: { x0: 48, y0: 11, x1: 80, y1: 33 },
              symbols: [
                { text: "选", confidence: 96, bbox: { x0: 48, y0: 11, x1: 64, y1: 32 } },
                { text: "择", confidence: 94, bbox: { x0: 64, y0: 12, x1: 80, y1: 33 } },
              ],
            },
            { text: "。", confidence: 90, bbox: { x0: 84, y0: 11, x1: 96, y1: 32 } },
          ],
        }],
      }],
    }],
  };
}

test("Chinese word tokens split into tight per-symbol tokens without inserted spaces", () => {
  const result = normalizeTesseractResult(cjkRaw(), meta({
    width: 200, height: 100, ocrWidth: 100, ocrHeight: 50,
  }));
  assert.equal(result.text, "文字选择。");
  assert.deepEqual(result.tokens.map((token) => token.text), ["文", "字", "选", "择", "。"]);
  assert.deepEqual(result.tokens.map((token) => token.lineId), ["l0", "l0", "l0", "l0", "l0"]);
  assert.ok(result.tokens.every((token) => token.spaceBefore === false));
  // Raw double-scale, and the first symbol is clipped from y=8/y=40 to line 10..32.
  assert.deepEqual(result.tokens[0].bbox, [20, 20, 54, 64]);
  assert.deepEqual(result.tokens[2].bbox, [96, 22, 128, 64]);
  assert.equal(result.tokens[3].confidence, 94);
  assert.deepEqual(result.lines[0].tokenIds, ["t0", "t1", "t2", "t3", "t4"]);
});

test("low-confidence punctuation-only hallucination is dropped, but words are never hidden by confidence", () => {
  const raw = {
    confidence: 42,
    blocks: [{
      paragraphs: [{
        lines: [{
          bbox: { x0: 0, y0: 0, x1: 100, y1: 30 },
          text: "@、 uncertain\n",
          words: [
            { text: "@、", confidence: 58, bbox: { x0: 0, y0: 0, x1: 40, y1: 30 }, symbols: [] },
            { text: "uncertain", confidence: 21, bbox: { x0: 45, y0: 2, x1: 100, y1: 28 }, symbols: [] },
          ],
        }],
      }],
    }],
  };
  const result = normalizeTesseractResult(raw, meta({ width: 100, height: 30, ocrWidth: 100, ocrHeight: 30 }));
  assert.deepEqual(result.tokens.map((token) => token.text), ["uncertain"]);
  assert.equal(result.tokens[0].confidence, 21);
  assert.equal(result.text, "uncertain");
});

test("empty Tesseract blocks produce a valid empty result", () => {
  const result = normalizeTesseractResult({ blocks: [], confidence: 0 }, meta({ width: 10, height: 10, ocrWidth: 10, ocrHeight: 10 }));
  assert.deepEqual(result.tokens, []);
  assert.deepEqual(result.lines, []);
  assert.equal(result.text, "");
  assert.equal(characterErrorRate("abc", "abc"), 0);
  assert.equal(characterErrorRate("", ""), 0);
  assert.equal(characterErrorRate("abc", ""), 1);
  assert.ok(characterErrorRate("abx", "abc") > 0);
});
