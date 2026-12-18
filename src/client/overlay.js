/**
 * DOM-only transparent text layer for DSH's stock image viewer.
 *
 * The stock <img> stays exactly where React put it. An absolutely positioned
 * overlay is appended beside it, using the image's natural-pixel coordinate
 * space and a CSS transform to follow the stock image box at any fit/zoom.
 * Nothing here replaces, wraps, or re-parents a stock element.
 */

export const OVERLAY_FONT_FAMILY =
  '"Segoe UI",Arial,"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';

/** Matches only the stock right-sidebar image body (not chat/Markdown images). */
export const STOCK_IMAGE_SELECTOR = "[data-image-preview] [data-document-zoom-surface] > img";

function normalizeRotation(value) {
  const degrees = Number(value) || 0;
  return ((Math.round(degrees / 90) * 90) % 360 + 360) % 360;
}

/**
 * Compute the CSS geometry used while a stock image is rotated by R.
 *
 * `width` and `height` are the stock image's unrotated rendered dimensions.
 * A 90/270 degree turn swaps the surface's layout box so the viewer's native
 * scrollport, panning bounds, and scrolling continue to match the visible
 * image. The overlay gets one equivalent affine transform from natural OCR
 * pixels to the image's final on-screen box.
 */
export function computeRotationLayout(input) {
  const width = Math.max(0, Number(input.width) || 0);
  const height = Math.max(0, Number(input.height) || 0);
  const naturalWidth = Math.max(0, Number(input.naturalWidth) || 0);
  const naturalHeight = Math.max(0, Number(input.naturalHeight) || 0);
  const rotation = normalizeRotation(input.rotation);
  const quarterTurn = rotation === 90 || rotation === 270;
  const surfaceWidth = quarterTurn ? height : width;
  const surfaceHeight = quarterTurn ? width : height;
  const left = (surfaceWidth - width) / 2;
  const top = (surfaceHeight - height) / 2;
  const scaleX = naturalWidth > 0 ? width / naturalWidth : 1;
  const scaleY = naturalHeight > 0 ? height / naturalHeight : 1;
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const overlayTransform =
    `translate(${left}px, ${top}px) ` +
    `translate(${halfWidth}px, ${halfHeight}px) ` +
    `rotate(${rotation}deg) ` +
    `translate(${-halfWidth}px, ${-halfHeight}px) ` +
    `scale(${scaleX}, ${scaleY})`;
  return {
    rotation,
    width,
    height,
    surfaceWidth,
    surfaceHeight,
    left,
    top,
    scaleX,
    scaleY,
    imgTransform: `rotate(${rotation}deg)`,
    overlayTransform,
  };
}

/**
 * Horizontal text scale that stretches a normally laid-out glyph run to the
 * OCR token's target width. Exported for unit tests.
 *
 * @param {{bbox:number[],text:string}} token
 * @param {(text:string,font:string)=>number} measureText
 */
export function measureTokenScale(token, measureText) {
  const width = token.bbox[2] - token.bbox[0];
  const height = Math.max(1, token.bbox[3] - token.bbox[1]);
  const font = `400 ${height}px ${OVERLAY_FONT_FAMILY}`;
  let measured = 0;
  try {
    measured = Number(measureText(token.text, font));
  } catch {
    measured = 0;
  }
  if (!Number.isFinite(measured) || measured <= 0 || !(width > 0)) return 1;
  return Math.min(100, Math.max(0.05, width / measured));
}

/**
 * Build the transparent, natively selectable overlay synchronously from a
 * normalized OCR result. The selection order is DOM order: line separators,
 * optional inter-word spaces, and tight transparent token boxes per line.
 */
export function createOverlayElement(result, options = {}) {
  const doc = options.document ?? globalThis.document;
  if (!doc || !result || !Array.isArray(result.lines) || result.lines.length === 0) return null;

  const root = doc.createElement("div");
  root.className = "dsh-its-overlay";
  root.setAttribute("data-its-overlay", "true");
  root.setAttribute("data-its-debug", options.debug === true ? "true" : "false");
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", options.label ?? "Recognized image text");
  const sourceWidth = Number(result.source?.width) || 0;
  const sourceHeight = Number(result.source?.height) || 0;
  if (sourceWidth > 0) root.style.width = `${sourceWidth}px`;
  if (sourceHeight > 0) root.style.height = `${sourceHeight}px`;
  root.style.left = "0px";
  root.style.top = "0px";
  root.style.transformOrigin = "0 0";

  let sharedContext = null;
  const measureText =
    typeof options.measureText === "function"
      ? options.measureText
      : (() => {
          try {
            const canvas = doc.createElement("canvas");
            sharedContext = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
            if (!sharedContext) return null;
            return (text, font) => {
              sharedContext.font = font;
              return sharedContext.measureText(text).width;
            };
          } catch {
            return null;
          }
        })();

  const tokensById = new Map();
  for (const token of Array.isArray(result.tokens) ? result.tokens : []) {
    tokensById.set(token.id, token);
  }

  const addSeparator = (kind, text) => {
    const separator = doc.createElement("span");
    separator.className = `dsh-its-sep dsh-its-sep-${kind}`;
    separator.setAttribute("data-its-sep", kind);
    separator.setAttribute("aria-hidden", "true");
    separator.textContent = text;
    root.appendChild(separator);
  };

  result.lines.forEach((line, lineIndex) => {
    if (lineIndex > 0) addSeparator("line", "\n");
    for (const tokenId of Array.isArray(line.tokenIds) ? line.tokenIds : []) {
      const token = tokensById.get(tokenId);
      if (!token) continue;
      if (token.spaceBefore) addSeparator("space", " ");
      const height = Math.max(1, token.bbox[3] - token.bbox[1]);
      const node = doc.createElement("span");
      node.className = "dsh-its-token";
      node.setAttribute("data-token-id", token.id);
      node.setAttribute("data-line-id", token.lineId);
      node.setAttribute("draggable", "false");
      node.style.left = `${token.bbox[0]}px`;
      node.style.top = `${token.bbox[1]}px`;
      node.style.fontSize = `${height}px`;
      if (measureText) {
        const scale = measureTokenScale(token, measureText);
        node.style.transform = `scaleX(${scale})`;
      }
      node.textContent = token.text;
      root.appendChild(node);
    }
  });
  return root;
}

/**
 * Forward a context-menu gesture on a transparent OCR token to the stock
 * image's own React trigger. The synthetic event targets the original <img>,
 * so DSH's own context-menu provider builds the stock image target from the
 * original session/path/URL and offers the normal Copy image / Download /
 * Save as actions. Plugin code never synthesizes or substitutes image data.
 */
export function forwardContextMenuEvent(session, event, win = globalThis.window) {
  const target = event?.target;
  const token = target && typeof target.closest === "function" ? target.closest(".dsh-its-token") : null;
  if (!token) return false;
  event.preventDefault();
  event.stopPropagation();
  const img = session?.img;
  if (!img || !img.isConnected) return true;
  const MouseEventCtor = win?.MouseEvent ?? globalThis.MouseEvent;
  if (typeof MouseEventCtor !== "function") return true;
  const forwarded = new MouseEventCtor("contextmenu", {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: win ?? null,
    detail: event.detail ?? 0,
    screenX: event.screenX ?? 0,
    screenY: event.screenY ?? 0,
    clientX: event.clientX ?? 0,
    clientY: event.clientY ?? 0,
    button: typeof event.button === "number" && event.button >= 0 ? event.button : 2,
    buttons: event.buttons || 2,
    ctrlKey: event.ctrlKey === true,
    shiftKey: event.shiftKey === true,
    altKey: event.altKey === true,
    metaKey: event.metaKey === true,
  });
  img.dispatchEvent(forwarded);
  return true;
}
