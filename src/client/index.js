/**
 * Client entry: invisible OCR enhancement for DSH's stock image viewer.
 *
 * Deliberately no document renderer, sidebar slot, locale strings, React
 * components, toolbars, progress indicators, or menus are registered. DSH's
 * built-in image body remains the viewer. The enhancer only observes it and
 * adds a transparent text layer after automatic local OCR completes.
 */
import { installStyle, STYLE_TAG_ID } from "./styles.js";
import {
  createStockOcrEnhancer,
  isImageReady,
  isVisibleImage,
} from "./stock-enhancer.js";
import {
  STOCK_IMAGE_SELECTOR,
  computeRotationLayout,
  createOverlayElement,
  forwardContextMenuEvent,
  measureTokenScale,
} from "./overlay.js";
import { BINARY_EXTENSIONS, SUPPORTED_EXTENSIONS, VIEWER_ID } from "./constants.js";
import { clampProgress, computeOcrSize, scaleBox, clipTokenVertical } from "./geometry.js";
import { normalizeCopiedText, normalizeOcrLine, shouldInsertSpace } from "./copy.js";
import { normalizeTesseractResult } from "./normalize-result.js";

/** No optional DSH client services are required; stock renderer stays active. */
export const inject = [];

export function apply(ctx) {
  installStyle();
  const enhancer = createStockOcrEnhancer();
  ctx.effect(() => enhancer.start(), "dsh-image-text-select: invisible OCR");
  return enhancer;
}

export {
  VIEWER_ID,
  SUPPORTED_EXTENSIONS,
  BINARY_EXTENSIONS,
  STYLE_TAG_ID,
  STOCK_IMAGE_SELECTOR,
  createStockOcrEnhancer,
  createOverlayElement,
  computeRotationLayout,
  forwardContextMenuEvent,
  measureTokenScale,
  isImageReady,
  isVisibleImage,
  clampProgress,
  computeOcrSize,
  scaleBox,
  clipTokenVertical,
  normalizeCopiedText,
  normalizeOcrLine,
  shouldInsertSpace,
  normalizeTesseractResult,
};
