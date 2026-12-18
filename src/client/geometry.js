/**
 * OCR coordinate geometry for Image Text Select.
 *
 * The stock DSH image viewer owns every normal display/zoom/pan calculation.
 * This module only maps OCR pixels and progress; see overlay.js for the
 * opt-in rotation transform.
 */

function roundCoord(value) {
  return Math.round(value * 1000) / 1000;
}

/**
 * Size of the OCR input. Only downscales, preserving aspect ratio as closely
 * as integer pixels allow. Longest edge is bounded by maxDim.
 */
export function computeOcrSize(width, height, maxDim) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new RangeError("Image dimensions must be positive finite numbers.");
  }
  if (!Number.isFinite(maxDim) || maxDim < 32) throw new RangeError("maxDim must be at least 32.");
  const w = Math.round(width);
  const h = Math.round(height);
  const longest = Math.max(w, h);
  if (longest <= maxDim) return { width: w, height: h, scaleX: 1, scaleY: 1, downscaled: false };
  const factor = maxDim / longest;
  const ocrWidth = Math.max(1, Math.round(w * factor));
  const ocrHeight = Math.max(1, Math.round(h * factor));
  return {
    width: ocrWidth,
    height: ocrHeight,
    scaleX: w / ocrWidth,
    scaleY: h / ocrHeight,
    downscaled: true,
  };
}

/**
 * Transform a Tesseract pixel box from OCR-input coordinates to original,
 * displayed image coordinates. Clamps to image bounds, rejects empty boxes.
 *
 * @param {{x0:number,y0:number,x1:number,y1:number}} raw
 * @param {{ocrWidth:number,ocrHeight:number,originalWidth:number,originalHeight:number}} frame
 * @returns {[number,number,number,number]|null}
 */
export function scaleBox(raw, frame) {
  if (
    raw === null ||
    raw === undefined ||
    !frame ||
    !Number.isFinite(frame.ocrWidth) ||
    !Number.isFinite(frame.ocrHeight) ||
    frame.ocrWidth <= 0 ||
    frame.ocrHeight <= 0 ||
    !Number.isFinite(frame.originalWidth) ||
    !Number.isFinite(frame.originalHeight) ||
    frame.originalWidth <= 0 ||
    frame.originalHeight <= 0
  ) {
    return null;
  }
  const coords = [raw.x0, raw.y0, raw.x1, raw.y1];
  if (!coords.every((value) => Number.isFinite(value))) return null;
  const sx = frame.originalWidth / frame.ocrWidth;
  const sy = frame.originalHeight / frame.ocrHeight;
  const x0 = roundCoord(Math.min(frame.originalWidth, Math.max(0, raw.x0 * sx)));
  const y0 = roundCoord(Math.min(frame.originalHeight, Math.max(0, raw.y0 * sy)));
  const x1 = roundCoord(Math.min(frame.originalWidth, Math.max(0, raw.x1 * sx)));
  const y1 = roundCoord(Math.min(frame.originalHeight, Math.max(0, raw.y1 * sy)));
  if (!(x1 > x0) || !(y1 > y0)) return null;
  return [x0, y0, x1, y1];
}

/**
 * Clamp a raw word/symbol box to the containing OCR line's vertical extent.
 * Some Tesseract chi_sim word boxes overshoot the line; clipping keeps the
 * highlight on the actual text row. Returns null if nothing remains.
 */
export function clipTokenVertical(rawBox, lineBox) {
  if (!rawBox) return null;
  const hasLine =
    lineBox &&
    Number.isFinite(lineBox.y0) &&
    Number.isFinite(lineBox.y1) &&
    lineBox.y1 > lineBox.y0;
  const y0 = hasLine ? Math.max(rawBox.y0, lineBox.y0) : rawBox.y0;
  const y1 = hasLine ? Math.min(rawBox.y1, lineBox.y1) : rawBox.y1;
  if (!(y1 > y0) || !(rawBox.x1 > rawBox.x0)) return null;
  return { x0: rawBox.x0, y0, x1: rawBox.x1, y1 };
}

export function clampProgress(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}
