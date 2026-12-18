import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clampScale,
  fitScale,
  rotatedHalfExtents,
  clampAxis,
  clampView,
  zoomAround,
  formatBytes,
  fillTemplate,
  computeOcrSize,
  scaleBox,
  clipTokenVertical,
} from "../../src/client/geometry.js";

test("forked scale helpers clamp and fit without enlarging", () => {
  assert.equal(clampScale(0), 0.02);
  assert.equal(clampScale(1e9), 16);
  assert.equal(clampScale(Number.NaN), 0.02);
  const stage = { w: 400, h: 300 };
  assert.equal(fitScale("fit", { w: 100, h: 100 }, stage, 0), 1);
  assert.equal(fitScale("fit", { w: 1000, h: 500 }, stage, 0), 0.4);
  assert.equal(fitScale("fit-width", { w: 1000, h: 500 }, stage, 0), 0.4);
  assert.equal(fitScale("fit", { w: 1000, h: 900 }, stage, 0), 300 / 900);
  assert.equal(fitScale("actual", { w: 1000, h: 900 }, stage, 0), 1);
  assert.equal(fitScale("fit", { w: 0, h: 0 }, stage, 0), 1);
  const portrait = { w: 720, h: 1280 };
  assert.equal(fitScale("fit", portrait, { w: 600, h: 760 }, 0, 90), 600 / 1280);
});

test("forked rotation and pan helpers", () => {
  const upright = rotatedHalfExtents({ w: 100, h: 50 }, 1, 0);
  assert.deepEqual([upright.hx, upright.hy], [50, 25]);
  const sideways = rotatedHalfExtents({ w: 100, h: 50 }, 1, 90);
  assert.ok(Math.abs(sideways.hx - 25) < 1e-9);
  assert.ok(Math.abs(sideways.hy - 50) < 1e-9);
  assert.equal(clampAxis(500, 300, 200), 100);
  assert.equal(clampAxis(-500, 300, 200), -100);
  assert.equal(clampAxis(500, 50, 200), 150);
  const clamped = clampView({ scale: 1, x: 900, y: -900, rotation: 0 }, { w: 1000, h: 500 }, { w: 400, h: 300 });
  assert.equal(clamped.x, 300);
  assert.equal(clamped.y, -100);
  const center = { x: 0, y: 0 };
  const next = zoomAround(center, { x: 100, y: 0 }, 2, 1);
  assert.equal(next.x, -100);
  assert.equal(next.y, 0);
  const back = zoomAround(next, { x: 100, y: 0 }, 1, 2);
  assert.ok(Math.abs(back.x) < 1e-9);
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1024), "1.0 KB");
  assert.equal(fillTemplate("缩放 {percent}%", { percent: 120 }), "缩放 120%");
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
