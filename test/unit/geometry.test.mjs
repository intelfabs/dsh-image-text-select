import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clampProgress,
  computeOcrSize,
  scaleBox,
  clipTokenVertical,
} from "../../src/client/geometry.js";

test("OCR progress clamps to an integer percentage", () => {
  assert.equal(clampProgress(42.6), 43);
  assert.equal(clampProgress(-10), 0);
  assert.equal(clampProgress(1000), 100);
  assert.equal(clampProgress(Number.NaN), 0);
});

test("OCR dimensions only downscale and preserve ratio for odd sizes", () => {
  assert.deepEqual(computeOcrSize(1200, 700, 2800), { width: 1200, height: 700, scaleX: 1, scaleY: 1, downscaled: false });
  const wide = computeOcrSize(3400, 820, 2800);
  assert.equal(wide.width, 2800);
  assert.equal(wide.height, 675);
  assert.equal(wide.downscaled, true);
  assert.ok(Math.abs(wide.scaleX - 3400 / 2800) < 1e-12);
  assert.ok(Math.abs(wide.scaleY - 820 / 675) < 1e-12);
  const odd = computeOcrSize(1001, 777, 333);
  assert.equal(odd.width, 333);
  assert.equal(odd.height, 258);
  assert.throws(() => computeOcrSize(0, 10, 2800), /positive/);
  assert.throws(() => computeOcrSize(10, 10, 5), /at least 32/);
});

test("bbox scaling maps OCR back to original pixels, including odd factors", () => {
  const frame = { ocrWidth: 333, ocrHeight: 258, originalWidth: 1001, originalHeight: 777 };
  assert.deepEqual(scaleBox({ x0: 10, y0: 20, x1: 110, y1: 120 }, frame), [
    30.06, 60.233, 330.661, 361.395,
  ]);
  const wide = { ocrWidth: 2800, ocrHeight: 675, originalWidth: 3400, originalHeight: 820 };
  const mapped = scaleBox({ x0: 100, y0: 50, x1: 500, y1: 100 }, wide);
  assert.equal(mapped[0], 121.429);
  assert.equal(mapped[2], 607.143);
  assert.ok(mapped[3] <= 820);
});

test("bbox scaling clamps out-of-range boxes and rejects empty ones", () => {
  const frame = { ocrWidth: 100, ocrHeight: 50, originalWidth: 200, originalHeight: 100 };
  assert.deepEqual(scaleBox({ x0: -20, y0: -5, x1: 150, y1: 80 }, frame), [0, 0, 200, 100]);
  assert.equal(scaleBox({ x0: 10, y0: 10, x1: 10, y1: 20 }, frame), null);
  assert.equal(scaleBox({ x0: -50, y0: 10, x1: -10, y1: 20 }, frame), null);
  assert.equal(scaleBox({ x0: 10, y0: 20, x1: 20, y1: 10 }, frame), null);
  assert.equal(scaleBox({ x0: Number.NaN, y0: 1, x1: 2, y1: 3 }, frame), null);
  assert.equal(scaleBox({ x0: 1, y0: 1, x1: 2, y1: 2 }, { ...frame, ocrWidth: 0 }), null);
});

test("token vertical clipping removes Tesseract line overshoot", () => {
  const line = { x0: 0, y0: 305, x1: 880, y1: 342 };
  assert.deepEqual(clipTokenVertical({ x0: 486, y0: 301, x1: 522, y1: 357 }, line), {
    x0: 486, y0: 305, x1: 522, y1: 342,
  });
  assert.deepEqual(clipTokenVertical({ x0: 10, y0: 300, x1: 30, y1: 400 }, line), {
    x0: 10, y0: 305, x1: 30, y1: 342,
  });
  assert.equal(clipTokenVertical({ x0: 10, y0: 20, x1: 30, y1: 40 }, line), null);
  assert.equal(clipTokenVertical({ x0: 10, y0: 10, x1: 10, y1: 20 }, line), null);
});
