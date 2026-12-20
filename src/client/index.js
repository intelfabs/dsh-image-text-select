/**
 * Client entry: invisible OCR enhancement for DSH's stock image viewer.
 *
 * Deliberately no document renderer, viewer toolbar, OCR menu, or replacement
 * viewer is registered. DSH's built-in image body remains the viewer. The
 * enhancer only observes it and adds a transparent text layer after automatic
 * local OCR completes. Language-pack management is a separate plugin-owned
 * `settings.section` rendered by Settings and the Plugins page outside the
 * stock viewer.
 */
import * as React from "react";
import { installStyle, STYLE_TAG_ID } from "./styles.js";
import { installManagementStyle, MANAGEMENT_STYLE_TAG_ID } from "./management-styles.js";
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
import { BINARY_EXTENSIONS, PLUGIN_NAME, SUPPORTED_EXTENSIONS, VIEWER_ID } from "./constants.js";
import { resolveLanguageApiBase } from "../host/catalog.js";
import { LanguageSettingsStore } from "./language-settings-store.js";
import { LanguageOfferCenter } from "./language-offer-center.js";
import { LanguageOfferHost } from "./language-offer-ui.js";
import { LANGUAGE_UI_DICTIONARIES, LANGUAGE_UI_NAMESPACE } from "./language-ui-copy.js";
import { LanguageSettingsPanel } from "./language-settings-ui.js";
import { clampProgress, computeOcrSize, scaleBox, clipTokenVertical } from "./geometry.js";
import { normalizeCopiedText, normalizeOcrLine, shouldInsertSpace } from "./copy.js";
import { normalizeTesseractResult } from "./normalize-result.js";

/** Supported DSH client services used for the plugin-owned settings section. */
export const inject = ["slots", "locale"];

export function apply(ctx) {
  installStyle();
  installManagementStyle();
  const languageStore = new LanguageSettingsStore({
    apiBase: resolveLanguageApiBase(globalThis.location, globalThis.document, globalThis),
  });
  const offerCenter = new LanguageOfferCenter({ store: languageStore });
  const enhancer = createStockOcrEnhancer({
    languageSettings: languageStore,
    offerCenter,
  });
  ctx.effect(
    () => {
      const disposeEnhancer = enhancer.start();
      return () => {
        if (typeof disposeEnhancer === "function") disposeEnhancer();
        else enhancer.stop();
        offerCenter.dispose();
        languageStore.dispose();
      };
    },
    "dsh-image-text-select: invisible OCR + language activation",
  );
  ctx.effect(
    () => ctx.locale.register(LANGUAGE_UI_NAMESPACE, LANGUAGE_UI_DICTIONARIES),
    "dsh-image-text-select: language-pack settings copy",
  );
  ctx.slots.inject("settings.section", () =>
    ctx.slots.register(
      {
        name: "settings.section",
        id: "dsh-image-text-select",
        module: PLUGIN_NAME,
        order: 80,
        label: () => ctx.locale.bind(LANGUAGE_UI_NAMESPACE)("nav"),
        locale: LANGUAGE_UI_NAMESPACE,
      },
      function ImageTextSelectLanguageSettings(props) {
        return React.createElement(LanguageSettingsPanel, { ...props, store: languageStore });
      },
    ));
  ctx.slots.inject("shell.overlay", () =>
    ctx.slots.register(
      {
        name: "shell.overlay",
        id: "dsh-image-text-select-language-offer",
        module: PLUGIN_NAME,
        order: 80,
        locale: LANGUAGE_UI_NAMESPACE,
      },
      function ImageTextSelectLanguageOffer(props) {
        return React.createElement(LanguageOfferHost, { ...props, offerCenter });
      },
    ));
  return enhancer;
}

export {
  VIEWER_ID,
  SUPPORTED_EXTENSIONS,
  BINARY_EXTENSIONS,
  STYLE_TAG_ID,
  MANAGEMENT_STYLE_TAG_ID,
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
  LanguageOfferCenter,
};
