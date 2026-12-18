/** Client plugin entry: registers the external right-sidebar image renderer. */
import { en, zh } from "./locales.js";
import { installStyle, STYLE_TAG_ID } from "./styles.js";
import { ImageDocumentBody, ImageViewer } from "./viewer.js";
import {
  BINARY_EXTENSIONS,
  LOCALE_NAMESPACE,
  SUPPORTED_EXTENSIONS,
  VIEWER_ID,
} from "./constants.js";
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
} from "./geometry.js";
import { extensionOf, fileNameOf, mediaTypeOf } from "./files.js";
import { normalizeCopiedText, normalizeOcrLine, shouldInsertSpace } from "./copy.js";
import { normalizeTesseractResult } from "./normalize-result.js";

export const inject = ["slots", "locale", "documentPreviews"];

/**
 * Register the external document-preview renderer for the plugin's lifetime.
 * No conversation lightbox handler is installed: v1 scope is the right sidebar.
 */
export function apply(ctx) {
  installStyle();
  const t = ctx.locale.bind(LOCALE_NAMESPACE);
  ctx.effect(
    () => ctx.locale.register(LOCALE_NAMESPACE, { zh, en }),
    "dsh-image-text-select: dictionaries",
  );
  ctx.effect(
    () =>
      ctx.documentPreviews.register({
        id: VIEWER_ID,
        extensions: SUPPORTED_EXTENSIONS,
        binaryExtensions: BINARY_EXTENSIONS,
        priority: "extension",
        title: () => t("viewerTitle"),
        loading: "bytes-complete",
        wrap: false,
      }),
    "dsh-image-text-select: metadata",
  );
  ctx.effect(
    () =>
      ctx.slots.inject("sidebar.right.tab.document", () =>
        ctx.slots.register(
          {
            name: "sidebar.right.tab.document",
            key: VIEWER_ID,
            locale: LOCALE_NAMESPACE,
            inject: () => ({ t }),
          },
          ImageDocumentBody,
        ),
      ),
    "dsh-image-text-select: document body",
  );
}

export {
  VIEWER_ID,
  SUPPORTED_EXTENSIONS,
  BINARY_EXTENSIONS,
  STYLE_TAG_ID,
  ImageDocumentBody,
  ImageViewer,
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
  extensionOf,
  fileNameOf,
  mediaTypeOf,
  normalizeCopiedText,
  normalizeOcrLine,
  shouldInsertSpace,
  normalizeTesseractResult,
};

// Backwards-friendly alias for the forked baseline's `fill` export.
export const fill = fillTemplate;
