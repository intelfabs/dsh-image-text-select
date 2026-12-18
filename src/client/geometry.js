/**
 * Coordinate and view geometry for Image Text Select.
 *
 * The scale/fit helpers in this file are forked from VFVrPQ/dsh-preview-image
 * 0.1.1 (MIT); see THIRD_PARTY_NOTICES.md. OCR box transforms are ours.
 */

export const MIN_SCALE = 0.02;
export const MAX_SCALE = 16;

export function clampScale(scale) {
  if (!Number.isFinite(scale) || scale <= 0) return MIN_SCALE;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/**
 * Fit scale for `fit`, `fit-width`, or `actual`, never enlarging past 100%.
 */
export function fitScale(mode, natural, stage, inset = 18, rotation = 0) {
  if (mode === "actual") return 1;
  if (natural === undefined || natural.w <= 0 || natural.h <= 0) return 1;
  const pad = typeof inset === "number" ? inset : 18;
  const sideways = Math.abs(((rotation || 0) % 180)) === 90;
  const width = sideways ? natural.h : natural.w;
  const height = sideways ? natural.w : natural.h;
  const availableWidth = Math.max(1, stage.w - pad * 2);
  const availableHeight = Math.max(1, stage.h - pad * 2);
  const widthRatio = availableWidth / width;
  const raw = mode === "fit-width" ? widthRatio : Math.min(widthRatio, availableHeight / height);
  return clampScale(Math.min(1, raw));
}

export function rotatedHalfExtents(natural, scale, rotation) {
  const radians = ((rotation || 0) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  return {
    hx: ((natural.w * cos + natural.h * sin) * scale) / 2,
    hy: ((natural.w * sin + natural.h * cos) * scale) / 2,
  };
}

export function clampAxis(value, half, stageHalf) {
  if (!Number.isFinite(value)) return 0;
  const limit = half <= stageHalf ? stageHalf - half : half - stageHalf;
  const bounded = Math.max(0, limit);
  return Math.min(bounded, Math.max(-bounded, value));
}

export function clampView(view, natural, stage) {
  if (natural.w <= 0 || natural.h <= 0 || stage.w <= 0 || stage.h <= 0) return view;
  const extents = rotatedHalfExtents(natural, view.scale, view.rotation);
  return {
    ...view,
    x: clampAxis(view.x, extents.hx, stage.w / 2),
    y: clampAxis(view.y, extents.hy, stage.h / 2),
  };
}

export function zoomAround(center, anchor, nextScale, scale) {
  if (scale <= 0 || nextScale <= 0) return center;
  const ratio = nextScale / scale;
  return {
    x: anchor.x + (center.x - anchor.x) * ratio,
    y: anchor.y + (center.y - anchor.y) * ratio,
  };
}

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

export function formatBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = unit === 0 ? String(Math.round(value)) : value.toFixed(value >= 100 ? 0 : 1);
  return rounded + " " + units[unit];
}

export function fillTemplate(template, values) {
  return String(template).replace(/\{(\w+)\}/g, (whole, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : whole,
  );
}

export function clampProgress(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}
