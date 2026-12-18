/**
 * Stylesheet for the invisible OCR layer.
 *
 * DSH's stock image viewer owns every normal surface, spacing, radius,
 * background, and zoom control. This file styles only the nodes this plugin
 * adds (the transparent text layer) plus the opt-in fullscreen state reached
 * through the R/F keyboard shortcuts. There is deliberately no normal-mode
 * rule for [data-image-preview], the stock image, its frame, or its controls.
 */
export const STYLE_TAG_ID = "dsh-image-text-select/viewer.css";

export const STYLE = [
  // The overlay is appended beside the stock <img> and follows its box. It has
  // no background, border, shadow, spacing contribution, or pointer hit area
  // except the tight transparent token boxes themselves.
  '[data-its-overlay]{position:absolute;left:0;top:0;overflow:visible;pointer-events:none;user-select:text;-webkit-user-select:text;transform-origin:0 0;z-index:1}',
  '[data-its-overlay] .dsh-its-token{position:absolute;display:block;box-sizing:content-box;margin:0;padding:0;border:0;white-space:pre;line-height:1;letter-spacing:0;word-spacing:0;font-family:"Segoe UI",Arial,"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif;font-weight:400;font-style:normal;font-kerning:none;font-variant-ligatures:none;font-feature-settings:"liga" 0,"clig" 0,"calt" 0;color:transparent;-webkit-text-fill-color:transparent;text-shadow:none;text-decoration:none;background:transparent;transform-origin:left top;pointer-events:auto;user-select:text;-webkit-user-select:text;-webkit-touch-callout:default;cursor:text;touch-action:manipulation}',
  '[data-its-overlay] .dsh-its-token::selection{background:rgba(0,132,255,.44);color:transparent;-webkit-text-fill-color:transparent}',
  '[data-its-overlay] .dsh-its-token::-moz-selection{background:rgba(0,132,255,.44);color:transparent;-webkit-text-fill-color:transparent}',
  '[data-its-overlay] .dsh-its-sep{position:absolute;left:0;top:0;z-index:-1;font:1px/1 "Segoe UI",Arial,sans-serif;white-space:pre;color:transparent;-webkit-text-fill-color:transparent;pointer-events:none;user-select:text;-webkit-user-select:text}',
  // Explicit debug opt-in for calibration/verification; absent in normal use.
  '[data-its-overlay][data-its-debug="true"] .dsh-its-token{color:rgba(220,38,38,.72);-webkit-text-fill-color:rgba(220,38,38,.72);outline:1px solid rgba(220,38,38,.44);background:rgba(255,255,255,.2)}',
  // Keyboard fullscreen is invisible until requested. Native :fullscreen
  // paints the dark viewing backdrop; the fixed fallback is used only when
  // the Fullscreen API refuses the request.
  '[data-document-zoom-frame][data-dsh-its-fullscreen="true"]{background-color:#0a0a0b}',
  '[data-document-zoom-frame][data-dsh-its-fallback-fullscreen="true"]{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;z-index:2147483400!important;background-color:#0a0a0b!important}',
  '@media (prefers-reduced-motion:reduce){[data-its-overlay] *{transition:none!important}}',
].join("\n");

export function installStyle(doc = globalThis.document) {
  if (!doc || typeof doc.createElement !== "function") return;
  const selector = 'style[data-plugin-css="' + STYLE_TAG_ID + '"]';
  let tag = doc.querySelector(selector);
  if (tag !== null && tag.textContent === STYLE) return;
  if (tag === null) {
    tag = doc.createElement("style");
    tag.dataset.plugin = "dsh-image-text-select";
    tag.dataset.pluginCss = STYLE_TAG_ID;
    doc.head.appendChild(tag);
  }
  tag.textContent = STYLE;
}
