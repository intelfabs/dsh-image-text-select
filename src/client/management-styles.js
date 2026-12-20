/**
 * Styles for the plugin-owned language settings section only.
 * Nothing here targets the stock image viewer or any DSH core class.
 */
export const MANAGEMENT_STYLE_TAG_ID = "dsh-image-text-select/languages.css";

export const MANAGEMENT_STYLE = [
  '.dsh-its-lang-root{box-sizing:border-box;max-width:760px;padding:4px 0 28px;color:var(--dsw-alias-label-primary,#1f2329);font-family:var(--dsw-font-family-system,"Segoe UI","Microsoft YaHei",sans-serif);font-size:14px;line-height:1.5}',
  '.dsh-its-lang-root *{box-sizing:border-box}',
  '.dsh-its-lang-title{margin:0 0 6px;font-size:20px;line-height:1.3;font-weight:650}',
  '.dsh-its-lang-intro,.dsh-its-lang-hint,.dsh-its-lang-privacy,.dsh-its-lang-meta,.dsh-its-lang-statusline{margin:0;color:var(--dsw-alias-label-secondary,#5c6470);font-size:13px}',
  '.dsh-its-lang-intro{margin-bottom:8px}',
  '.dsh-its-lang-privacy{color:var(--dsw-alias-label-tertiary,#747b87);margin-bottom:18px}',
  '.dsh-its-lang-section{margin:0 0 20px}',
  '.dsh-its-lang-section-title{margin:0 0 4px;font-size:15px;font-weight:600}',
  '.dsh-its-lang-hint{margin-bottom:10px}',
  '.dsh-its-lang-list{display:flex;flex-direction:column;gap:8px}',
  '.dsh-its-lang-row{border:1px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2,#dcdfe5));border-radius:14px;background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-module-platform,#fff));padding:13px 14px}',
  '.dsh-its-lang-row-main{display:flex;align-items:flex-start;justify-content:space-between;gap:14px}',
  '.dsh-its-lang-row-info{min-width:0;flex:1 1 auto}',
  '.dsh-its-lang-name{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-weight:600;font-size:14px}',
  '.dsh-its-lang-native{color:var(--dsw-alias-label-secondary,#5c6470);font-weight:400;font-size:13px}',
  '.dsh-its-lang-active-mark{display:inline-flex;align-items:center;border-radius:999px;padding:1px 8px;font-size:11px;font-weight:600;color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2f6fed);background:color-mix(in srgb,var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2f6fed) 10%,transparent)}',
  '.dsh-its-lang-meta{margin-top:3px;font-size:12px;word-break:break-word}',
  '.dsh-its-lang-state{margin-top:4px;font-size:12px;color:var(--dsw-alias-label-secondary,#5c6470)}',
  '.dsh-its-lang-state[data-tone="ready"]{color:var(--dsw-alias-label-secondary,#356248)}',
  '.dsh-its-lang-state[data-tone="error"]{color:var(--dsw-alias-label-danger,#b42318)}',
  '.dsh-its-lang-actions{display:flex;align-items:center;gap:7px;flex:0 0 auto;flex-wrap:wrap;justify-content:flex-end}',
  '.dsh-its-lang-btn{appearance:none;border:0;border-radius:8px;min-height:30px;padding:0 11px;font:inherit;font-size:12px;font-weight:550;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;color:var(--dsw-alias-label-primary,#1f2329);background:var(--dsw-alias-interactive-bg-hover,#eef0f3)}',
  '.dsh-its-lang-btn:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary,#1f2329) 11%,transparent)}',
  '.dsh-its-lang-btn:focus-visible,.dsh-its-lang-check:focus-visible{outline:2px solid var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2f6fed);outline-offset:2px}',
  '.dsh-its-lang-btn:disabled{opacity:.48;cursor:default}',
  '.dsh-its-lang-btn-primary{color:#fff;background:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2f6fed)}',
  '.dsh-its-lang-btn-primary:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2f6fed) 88%,#000)}',
  '.dsh-its-lang-btn-danger{color:var(--dsw-alias-label-danger,#b42318)}',
  '.dsh-its-lang-check{width:17px;height:17px;accent-color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2f6fed);cursor:pointer;flex:0 0 auto}',
  '.dsh-its-lang-check:disabled{opacity:.5;cursor:default}',
  '.dsh-its-lang-toggle{display:inline-flex;align-items:center;gap:8px;font-weight:600;font-size:14px;cursor:pointer}',
  '.dsh-its-lang-toggle-hint{margin:4px 0 0 25px}',
  '.dsh-its-lang-progress-row{margin-top:10px}',
  '.dsh-its-lang-progress{height:6px;border-radius:999px;overflow:hidden;background:var(--dsw-alias-border-l2,#e3e6eb)}',
  '.dsh-its-lang-progress-fill{height:100%;border-radius:999px;background:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2f6fed);transition:width 120ms linear}',
  '.dsh-its-lang-error{margin:0 0 12px;padding:9px 11px;border-radius:9px;border:1px solid color-mix(in srgb,var(--dsw-alias-label-danger,#b42318) 24%,transparent);background:color-mix(in srgb,var(--dsw-alias-label-danger,#b42318) 7%,transparent);color:var(--dsw-alias-label-danger,#b42318);font-size:13px}',
  '.dsh-its-lang-error-row{margin-top:7px;font-size:12px;color:var(--dsw-alias-label-danger,#b42318)}',
  '.dsh-its-lang-empty{font-size:13px;color:var(--dsw-alias-label-secondary,#5c6470)}',
  '@media (max-width:560px){.dsh-its-lang-row-main{flex-direction:column}.dsh-its-lang-actions{justify-content:flex-start;width:100%}}',
  '@media (prefers-reduced-motion:reduce){.dsh-its-lang-progress-fill{transition:none}}',
].join("\n");

export function installManagementStyle(doc = globalThis.document) {
  if (!doc || typeof doc.createElement !== "function") return;
  const selector = 'style[data-plugin-css="' + MANAGEMENT_STYLE_TAG_ID + '"]';
  let tag = doc.querySelector?.(selector) ?? null;
  if (tag !== null && tag.textContent === MANAGEMENT_STYLE) return;
  if (tag === null) {
    tag = doc.createElement("style");
    tag.dataset.plugin = "dsh-image-text-select";
    tag.dataset.pluginCss = MANAGEMENT_STYLE_TAG_ID;
    doc.head.appendChild(tag);
  }
  tag.textContent = MANAGEMENT_STYLE;
}
