/**
 * Scoped stylesheet for Image Text Select. All selectors start at the plugin
 * root attribute, so nothing leaks into DSH or the host page.
 */
export const STYLE_TAG_ID = "dsh-image-text-select/viewer.css";

export const STYLE = [
  '[data-dsh-image-text-select]{display:flex;flex-direction:column;flex:1 1 auto;height:100%;min-height:0;min-width:0;box-sizing:border-box;color:var(--dsw-alias-label-primary,#1f2329);background:var(--dsw-alias-bg-document-preview,transparent);font:inherit}',
  // OCR action bar
  '[data-dsh-image-text-select] .dsh-its-ocrbar{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;flex:none;box-sizing:border-box;padding:6px 9px;border-bottom:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.08));background:var(--dsw-alias-bg-layer-1,rgba(248,248,245,.94));color:var(--dsw-alias-label-primary,#1f2329)}',
  '[data-dsh-image-text-select] .dsh-its-ocr-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px;flex:0 1 auto;min-width:0}',
  '[data-dsh-image-text-select] .dsh-its-btn{appearance:none;-webkit-appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:36px;padding:0 12px;border-radius:8px;border:1px solid transparent;font-family:inherit;font-weight:600;font-size:12px;line-height:1.2;white-space:nowrap;cursor:pointer;box-sizing:border-box;touch-action:manipulation;transition:background-color .12s,color .12s,border-color .12s,opacity .12s}',
  '[data-dsh-image-text-select] .dsh-its-btn svg{width:15px;height:15px;display:block;flex:none}',
  '[data-dsh-image-text-select] .dsh-its-primary{color:#fff;background:var(--dsw-alias-label-accent,#2563eb);border-color:var(--dsw-alias-label-accent,#2563eb)}',
  '[data-dsh-image-text-select] .dsh-its-primary:hover:not(:disabled){filter:brightness(1.06)}',
  '[data-dsh-image-text-select] .dsh-its-primary[data-active="true"]{color:var(--dsw-alias-label-accent,#2563eb);background:var(--dsw-alias-interactive-bg-selected,rgba(37,99,235,.14));border-color:var(--dsw-alias-label-accent,#2563eb)}',
  '[data-dsh-image-text-select] .dsh-its-secondary{color:var(--dsw-alias-label-primary,#1f2329);background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.055));border-color:var(--dsw-alias-border-l2,rgba(0,0,0,.1))}',
  '[data-dsh-image-text-select] .dsh-its-secondary:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.11))}',
  '[data-dsh-image-text-select] .dsh-its-btn:disabled{opacity:.48;cursor:default}',
  '[data-dsh-image-text-select] .dsh-its-btn:focus-visible,[data-dsh-image-text-select] .dsh-ip-button:focus-visible,[data-dsh-image-text-select] .dsh-ip-percent:focus-visible{outline:2px solid var(--dsw-alias-label-accent,#2563eb);outline-offset:2px}',
  '[data-dsh-image-text-select] .dsh-its-btn[data-copy-state="copied"]{color:#0a6b45;border-color:rgba(10,107,69,.35);background:rgba(10,170,105,.13)}',
  '[data-dsh-image-text-select] .dsh-its-btn[data-copy-state="failed"]{color:var(--dsw-alias-state-error-label,#d32029);border-color:rgba(211,32,41,.35)}',
  '[data-dsh-image-text-select] .dsh-its-status{flex:1 1 130px;min-width:0;font-size:11px;line-height:1.35;color:var(--dsw-alias-label-secondary,#5f6368);overflow-wrap:anywhere}',
  '[data-dsh-image-text-select] .dsh-its-status[data-its-error="true"]{color:var(--dsw-alias-state-error-label,#d32029)}',
  // Stage, frame, toolbar (adapted from the fork baseline)
  '[data-dsh-image-text-select] .dsh-ip-stage{position:relative;flex:1 1 auto;min-height:0;min-width:0;overflow:hidden;touch-action:none;cursor:grab;background-color:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.04));background-image:linear-gradient(45deg,rgba(0,0,0,.055) 25%,transparent 25%,transparent 75%,rgba(0,0,0,.055) 75%),linear-gradient(45deg,rgba(0,0,0,.055) 25%,transparent 25%,transparent 75%,rgba(0,0,0,.055) 75%);background-size:16px 16px;background-position:0 0,8px 8px}',
  '[data-dsh-image-text-select] .dsh-ip-stage:active{cursor:grabbing}',
  '[data-dsh-image-text-select][data-its-ocr-mode="select"] .dsh-ip-stage{cursor:text;touch-action:auto}',
  '[data-dsh-image-text-select][data-its-ocr-mode="select"] .dsh-ip-stage:active{cursor:text}',
  '[data-dsh-image-text-select] .dsh-ip-frame{position:absolute;left:50%;top:50%;transform-origin:center center;will-change:transform;box-shadow:0 2px 18px rgba(0,0,0,.22);background:transparent;user-select:none;-webkit-user-select:none}',
  '[data-dsh-image-text-select] .dsh-ip-image{display:block;width:100%;height:100%;object-fit:fill;user-select:none;-webkit-user-select:none;-webkit-user-drag:none;pointer-events:none}',
  '[data-dsh-image-text-select][data-its-ocr-mode="browse"] .dsh-ip-image{pointer-events:auto}',
  '[data-dsh-image-text-select] .dsh-ip-status{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;margin:0;padding:24px;font-size:13px;text-align:center;color:var(--dsw-alias-label-secondary,#5f6368);pointer-events:none}',
  '[data-dsh-image-text-select] .dsh-ip-status.dsh-ip-error{color:var(--dsw-alias-state-error-label,#d32029)}',
  '[data-dsh-image-text-select] .dsh-ip-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;flex:none;padding:6px 10px;border-top:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.08));background:var(--dsw-alias-bg-layer-1,rgba(248,248,245,.94));box-sizing:border-box}',
  '[data-dsh-image-text-select] .dsh-ip-meta{flex:1 1 90px;min-width:0;font-size:11px;line-height:1.4;color:var(--dsw-alias-label-tertiary,#8a8f98);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-left:2px}',
  '[data-dsh-image-text-select] .dsh-ip-group{display:flex;align-items:center;gap:2px;flex:none;padding:2px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}',
  '[data-dsh-image-text-select] .dsh-ip-button{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-primary,#1f2329);width:28px;height:28px;padding:0;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;font:inherit;font-size:11px;line-height:1}',
  '[data-dsh-image-text-select] .dsh-ip-button:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.1))}',
  '[data-dsh-image-text-select] .dsh-ip-button[data-active="true"]{color:var(--dsw-alias-label-accent,#2563eb);background:var(--dsw-alias-interactive-bg-selected,rgba(64,128,255,.16))}',
  '[data-dsh-image-text-select] .dsh-ip-button svg{width:15px;height:15px;display:block}',
  '[data-dsh-image-text-select] .dsh-ip-percent{appearance:none;border:0;background:transparent;color:inherit;font:inherit;font-size:11px;font-variant-numeric:tabular-nums;min-width:42px;height:28px;padding:0 4px;border-radius:6px;cursor:pointer;text-align:center}',
  '[data-dsh-image-text-select] .dsh-ip-percent:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.1))}',
  '[data-dsh-image-text-select] .dsh-ip-text{width:auto;padding:0 7px;font-variant-numeric:tabular-nums}',
  '[data-dsh-image-text-select]:fullscreen{width:100vw;height:100vh;background:#0a0a0b;color:#f2f3f5}',
  '[data-dsh-image-text-select][data-fallback-fullscreen="true"]{position:fixed;inset:0;z-index:2147483400;width:100vw;height:100vh;max-width:none;max-height:none;background:#0a0a0b;color:#f2f3f5}',
  '[data-dsh-image-text-select][data-fullscreen="true"] .dsh-ip-stage{background-color:#000;background-image:none}',
  '[data-dsh-image-text-select][data-fullscreen="true"] .dsh-ip-toolbar,[data-dsh-image-text-select][data-fullscreen="true"] .dsh-its-ocrbar{background:rgba(20,20,22,.86);border-color:rgba(255,255,255,.12);color:#f2f3f5}',
  '[data-dsh-image-text-select][data-fullscreen="true"] .dsh-ip-button,[data-dsh-image-text-select][data-fullscreen="true"] .dsh-ip-percent{color:#f2f3f5}',
  '[data-dsh-image-text-select][data-fullscreen="true"] .dsh-ip-group{background:rgba(255,255,255,.1)}',
  '[data-dsh-image-text-select][data-fullscreen="true"] .dsh-ip-group .dsh-ip-button:hover{background:rgba(255,255,255,.18)}',
  '[data-dsh-image-text-select][data-fullscreen="true"] .dsh-ip-meta,[data-dsh-image-text-select][data-fullscreen="true"] .dsh-its-status{color:rgba(255,255,255,.7)}',
  '[data-dsh-image-text-select][data-fullscreen="true"] .dsh-its-secondary{color:#f2f3f5;background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.18)}',
  // PDF.js-style transparent selectable overlay
  '[data-dsh-image-text-select] .dsh-its-overlay{position:absolute;inset:0;overflow:visible;pointer-events:none;user-select:none;-webkit-user-select:none;z-index:3}',
  '[data-dsh-image-text-select][data-its-ocr-mode="select"] .dsh-its-overlay{user-select:text;-webkit-user-select:text}',
  '[data-dsh-image-text-select] .dsh-its-token{position:absolute;display:block;box-sizing:content-box;margin:0;padding:0;border:0;white-space:pre;line-height:1;letter-spacing:0;word-spacing:0;font-family:"Segoe UI",Arial,"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif;font-weight:400;font-style:normal;font-kerning:none;font-variant-ligatures:none;font-feature-settings:"liga" 0,"clig" 0,"calt" 0;color:transparent;-webkit-text-fill-color:transparent;text-shadow:none;text-decoration:none;background:transparent;transform-origin:left top;pointer-events:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;cursor:default}',
  '[data-dsh-image-text-select][data-its-ocr-mode="select"] .dsh-its-token{pointer-events:auto;user-select:text;-webkit-user-select:text;-webkit-touch-callout:default;cursor:text;touch-action:auto}',
  '[data-dsh-image-text-select] .dsh-its-token::selection{background:rgba(0,132,255,.44);color:transparent;-webkit-text-fill-color:transparent}',
  '[data-dsh-image-text-select] .dsh-its-token::-moz-selection{background:rgba(0,132,255,.44);color:transparent;-webkit-text-fill-color:transparent}',
  '[data-dsh-image-text-select] .dsh-its-sep{position:absolute;left:0;top:0;z-index:-1;font:1px/1 "Segoe UI",Arial,sans-serif;white-space:pre;color:transparent;-webkit-text-fill-color:transparent;pointer-events:none;user-select:text;-webkit-user-select:text}',
  '[data-dsh-image-text-select][data-its-ocr-mode="browse"] .dsh-its-sep{user-select:none;-webkit-user-select:none}',
  // Debug mode keeps text/boxes visible for calibration without touching normal mode.
  '[data-dsh-image-text-select][data-its-debug="true"] .dsh-its-token{color:rgba(220,38,38,.72);-webkit-text-fill-color:rgba(220,38,38,.72);outline:1px solid rgba(220,38,38,.44);background:rgba(255,255,255,.2)}',
  '[data-dsh-image-text-select][data-its-debug="true"] .dsh-its-token::selection{background:rgba(0,132,255,.44);color:transparent;-webkit-text-fill-color:transparent}',
  '@media (max-width:480px){[data-dsh-image-text-select] .dsh-its-ocrbar{padding:6px;gap:5px}[data-dsh-image-text-select] .dsh-its-btn{min-height:38px;padding:0 11px}[data-dsh-image-text-select] .dsh-its-status{flex-basis:100%;padding:1px 2px 2px}}',
  '@media (prefers-reduced-motion:reduce){[data-dsh-image-text-select] *{transition:none!important}}',
].join("\n");

export function installStyle(doc = globalThis.document) {
  if (!doc || typeof doc.createElement !== "function") return;
  if (doc.querySelector('style[data-plugin-css="' + STYLE_TAG_ID + '"]') !== null) return;
  const tag = doc.createElement("style");
  tag.dataset.plugin = "dsh-image-text-select";
  tag.dataset.pluginCss = STYLE_TAG_ID;
  tag.textContent = STYLE;
  doc.head.appendChild(tag);
}
