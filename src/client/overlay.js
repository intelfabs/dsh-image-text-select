/** PDF.js-style transparent, absolutely positioned DOM text layer. */
import React from "react";

export const OVERLAY_FONT_FAMILY =
  '"Segoe UI",Arial,"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';

/**
 * Compute the horizontal scale that stretches a normally laid-out glyph run
 * to the OCR token's target width. Exported for geometry unit tests.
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
 * @param {object} props result, selectable mode, debug flag, accessible label.
 */
export function SelectableOverlay(props) {
  const { result, debug = false, label } = props;
  const rootRef = React.useRef(null);
  const tokensById = React.useMemo(() => {
    const map = new Map();
    for (const token of result?.tokens ?? []) map.set(token.id, token);
    return map;
  }, [result]);

  React.useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || typeof document === "undefined") return;
    const canvas = document.createElement("canvas");
    const context = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (!context) return;
    const nodes = root.querySelectorAll("[data-token-id]");
    for (const node of nodes) {
      const token = tokensById.get(node.getAttribute("data-token-id"));
      if (!token) continue;
      const scale = measureTokenScale(token, (text, font) => {
        context.font = font;
        return context.measureText(text).width;
      });
      node.style.transform = `scaleX(${scale})`;
    }
    canvas.width = 0;
    canvas.height = 0;
  }, [result, tokensById]);

  if (!result || !Array.isArray(result.lines) || result.lines.length === 0) return null;

  const children = [];
  result.lines.forEach((line, lineIndex) => {
    if (lineIndex > 0) {
      // Explicit selectable newline separator between OCR lines. It is a 1px
      // transparent absolute span so it never affects visual layout.
      children.push(
        <span key={`sep-line-${line.id}`} className="dsh-its-sep dsh-its-sep-line" aria-hidden="true">
          {"\n"}
        </span>,
      );
    }
    line.tokenIds.forEach((tokenId) => {
      const token = tokensById.get(tokenId);
      if (!token) return;
      if (token.spaceBefore) {
        children.push(
          <span key={`sep-space-${token.id}`} className="dsh-its-sep dsh-its-sep-space" aria-hidden="true">
            {" "}
          </span>,
        );
      }
      const height = Math.max(1, token.bbox[3] - token.bbox[1]);
      children.push(
        <span
          key={token.id}
          className="dsh-its-token"
          data-token-id={token.id}
          data-line-id={token.lineId}
          draggable={false}
          style={{
            left: `${token.bbox[0]}px`,
            top: `${token.bbox[1]}px`,
            fontSize: `${height}px`,
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {token.text}
        </span>,
      );
    });
  });

  return (
    <div
      ref={rootRef}
      className="dsh-its-overlay"
      data-its-overlay="true"
      data-its-debug={debug ? "true" : "false"}
      role="group"
      aria-label={label}
    >
      {children}
    </div>
  );
}
