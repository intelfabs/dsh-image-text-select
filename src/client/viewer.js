/**
 * Enhanced image viewer with local offline OCR and native text selection.
 *
 * The zoom/pan/fit/rotate/full-screen viewer and its toolbar logic are forked
 * from VFVrPQ/dsh-preview-image 0.1.1 (MIT) and adapted for rc.4. The OCR state
 * machine, cache, copy normalizer, and selectable overlay are added here.
 */
import React from "react";
import {
  clampScale,
  fitScale,
  clampView,
  zoomAround,
  formatBytes,
  fillTemplate,
  clampProgress,
} from "./geometry.js";
import { fileNameOf, mediaTypeOf } from "./files.js";
import { OcrToolbar } from "./toolbar.js";
import { SelectableOverlay } from "./overlay.js";
import { OcrController } from "./ocr-controller.js";
import { prepareOcrInput, PreparationError } from "./image-preprocess.js";
import { normalizeTesseractResult } from "./normalize-result.js";
import { ResultCache, buildCacheKey, resultCache } from "./cache.js";
import { hashBytes } from "./hash.js";
import { copyTextToClipboard, normalizeCopiedText } from "./copy.js";
import {
  DEBUG_GLOBAL,
  MAX_OCR_DIM,
  OCR_ENGINE_VERSION,
  OCR_LANGUAGE_LIST,
  resolveAssetBase,
  timeoutForDevice,
} from "./constants.js";

const ZOOM_STEP = 1.25;
const INSET = 18;

function createInitialOcr() {
  return { status: "idle", progress: 0, result: null, errorCode: null };
}

function readInitialDebug() {
  try {
    if (globalThis[DEBUG_GLOBAL] === true) return true;
    const params = new URLSearchParams(globalThis.location?.search || "");
    return params.get("itsDebug") === "1";
  } catch {
    return false;
  }
}

function clearTextSelectionWithin(root) {
  try {
    if (typeof window === "undefined" || !root) return;
    const selection = window.getSelection?.();
    if (!selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (root === range.commonAncestorContainer || root.contains(range.commonAncestorContainer) || root.contains(selection.anchorNode)) {
      selection.removeAllRanges();
    }
  } catch {
    // A stale selection is harmless.
  }
}

function icon(children) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

function iconMinus() {
  return icon(<path d="M5 12h14" />);
}

function iconPlus() {
  return icon(<path d="M12 5v14M5 12h14" />);
}

function iconFit() {
  return icon(<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />);
}

function iconFitWidth() {
  return icon(<path d="M4 12h16M7 9l-3 3 3 3M17 9l3 3-3 3" />);
}

function iconRotate() {
  return icon(<path d="M4.5 9.5A8 8 0 1 1 4 14M4 4v6h6" />);
}

function iconFullscreen() {
  return icon(<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />);
}

function toolbarButton(props) {
  return (
    <button
      key={props.keyName}
      type="button"
      className={props.text === true ? "dsh-ip-button dsh-ip-text" : "dsh-ip-button"}
      data-preview-image-control="true"
      data-action={props.action}
      data-active={props.active === true ? "true" : "false"}
      title={props.label}
      aria-label={props.label}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

/**
 * @param {object} props src, data bytes, mediaType, name, size, t, optional cache/controller overrides for tests.
 */
export function ImageViewer(props) {
  const {
    src,
    data,
    mediaType,
    name,
    size,
    t,
    debug = readInitialDebug(),
    cache = resultCache,
    controllerFactory,
  } = props;
  const rootRef = React.useRef(null);
  const stageRef = React.useRef(null);
  const imgRef = React.useRef(null);
  const overlayRef = React.useRef(null);
  const dragRef = React.useRef(null);
  const suppressClickRef = React.useRef(false);
  const controllerRef = React.useRef(null);
  const epochRef = React.useRef(0);
  const runSeqRef = React.useRef(0);
  const selectModeRef = React.useRef(false);
  const ocrRef = React.useRef(createInitialOcr());
  const copyTimerRef = React.useRef(0);

  const [stage, setStage] = React.useState({ w: 0, h: 0 });
  const [natural, setNatural] = React.useState({ w: 0, h: 0 });
  const [view, setView] = React.useState({ scale: 1, x: 0, y: 0, rotation: 0 });
  const [fitMode, setFitMode] = React.useState("fit");
  const [fitRequest, setFitRequest] = React.useState(0);
  const [state, setState] = React.useState("loading");
  const [fullscreen, setFullscreen] = React.useState(false);
  const [fallback, setFallback] = React.useState(false);
  const [ocr, setOcr] = React.useState(createInitialOcr);
  const [ocrMode, setOcrMode] = React.useState("browse");
  const [copyState, setCopyState] = React.useState("idle");

  ocrRef.current = ocr;
  selectModeRef.current = ocrMode === "select";

  const stageValue = React.useRef(stage);
  const naturalValue = React.useRef(natural);
  const viewValue = React.useRef(view);
  stageValue.current = stage;
  naturalValue.current = natural;
  viewValue.current = view;

  const clearSelection = React.useCallback(() => {
    clearTextSelectionWithin(rootRef.current);
  }, []);

  const showCopyFeedback = React.useCallback((next) => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    setCopyState(next);
    if (next === "copied" || next === "failed") {
      copyTimerRef.current = setTimeout(() => setCopyState("idle"), 1600);
    }
  }, []);

  // Reset all image-bound state before paint whenever the bytes change. The
  // epoch and run sequence make every in-flight result stale immediately.
  React.useLayoutEffect(() => {
    epochRef.current += 1;
    runSeqRef.current += 1;
    if (controllerRef.current) controllerRef.current.cancel();
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    selectModeRef.current = false;
    setOcr(createInitialOcr());
    setOcrMode("browse");
    setCopyState("idle");
    setNatural({ w: 0, h: 0 });
    setView({ scale: 1, x: 0, y: 0, rotation: 0 });
    setFitMode("fit");
    setFitRequest((value) => value + 1);
    setState("loading");
    setFullscreen(false);
    setFallback(false);
    clearSelection();
  }, [src, clearSelection]);

  React.useEffect(() => {
    return () => {
      epochRef.current += 1;
      runSeqRef.current += 1;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (controllerRef.current) {
        controllerRef.current.dispose();
        controllerRef.current = null;
      }
    };
  }, []);

  React.useEffect(() => {
    const element = stageRef.current;
    if (element === null) return undefined;
    const measure = () => setStage({ w: element.clientWidth, h: element.clientHeight });
    measure();
    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const settle = React.useCallback((next) => clampView(next, naturalValue.current, stageValue.current), []);

  const update = React.useCallback(
    (patch) => {
      setView((current) => settle({ ...current, ...patch }));
    },
    [settle],
  );

  const applyMode = React.useCallback((next) => {
    setFitMode(next);
    setFitRequest((value) => value + 1);
  }, []);

  React.useEffect(() => {
    if (fitMode !== "fit" && fitMode !== "fit-width" && fitMode !== "actual") return;
    if (natural.w <= 0 || stage.w <= 0 || stage.h <= 0) return;
    const scale = fitScale(fitMode, natural, stage, INSET, view.rotation);
    setView((current) => settle({ ...current, scale, x: 0, y: 0 }));
  }, [fitMode, fitRequest, natural.w, natural.h, stage.w, stage.h, view.rotation, settle]);

  const zoomAt = React.useCallback(
    (factor, anchor) => {
      setFitMode("manual");
      setView((current) => {
        const scale = clampScale(current.scale * factor);
        if (scale === current.scale) return current;
        const center = zoomAround({ x: current.x, y: current.y }, anchor, scale, current.scale);
        return settle({ ...current, scale, x: center.x, y: center.y });
      });
    },
    [settle],
  );

  const zoomCenter = React.useCallback((factor) => zoomAt(factor, { x: 0, y: 0 }), [zoomAt]);

  const anchorOf = React.useCallback((clientX, clientY) => {
    const element = stageRef.current;
    const box = element === null ? { left: 0, top: 0 } : element.getBoundingClientRect();
    const current = stageValue.current;
    return { x: clientX - box.left - current.w / 2, y: clientY - box.top - current.h / 2 };
  }, []);

  const onWheel = React.useCallback(
    (event) => {
      // In Select mode the overlay owns pointer gestures. Do not pan the image
      // underneath a text selection drag or wheel gesture.
      if (selectModeRef.current) return;
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-event.deltaY * 0.0015);
        zoomAt(factor, anchorOf(event.clientX, event.clientY));
        return;
      }
      const current = stageValue.current;
      const unit = event.deltaMode === 1 ? 16 : 1;
      const unitX = event.deltaMode === 2 ? Math.max(1, current.w) : unit;
      const unitY = event.deltaMode === 2 ? Math.max(1, current.h) : unit;
      setView((v) =>
        settle({ ...v, x: v.x - event.deltaX * unitX, y: v.y - event.deltaY * unitY }),
      );
    },
    [anchorOf, settle, zoomAt],
  );

  React.useEffect(() => {
    const element = stageRef.current;
    if (element === null) return undefined;
    const handler = (event) => onWheel(event);
    element.addEventListener("wheel", handler, { passive: false });
    return () => element.removeEventListener("wheel", handler);
  }, [onWheel]);

  const rotate = React.useCallback(() => {
    setView((current) => settle({ ...current, rotation: (current.rotation + 90) % 360 }));
  }, [settle]);

  const toggleFullscreen = React.useCallback(() => {
    const element = rootRef.current;
    if (element === null) return;
    if (fallback) {
      setFallback(false);
      return;
    }
    if (typeof document !== "undefined" && document.fullscreenElement === element) {
      document.exitFullscreen().catch(() => {});
      return;
    }
    if (typeof element.requestFullscreen === "function") {
      element.requestFullscreen().catch(() => setFallback(true));
      return;
    }
    setFallback(true);
  }, [fallback]);

  React.useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const onChange = () => setFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const handleKey = React.useCallback(
    (event) => {
      const key = event.key;
      if (selectModeRef.current) {
        if (key === "Escape") {
          event.preventDefault();
          selectModeRef.current = false;
          setOcrMode("browse");
          clearSelection();
        }
        // Do not hijack typing keys or copy shortcuts while selecting text.
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      // Holding a toggle key must not flip the state back and forth.
      if (event.repeat && /^[fFrR01]$/.test(key)) return;
      if (key === "Escape") {
        if (fallback) {
          event.preventDefault();
          setFallback(false);
          return;
        }
        if (typeof document !== "undefined" && document.fullscreenElement === rootRef.current) {
          event.preventDefault();
          document.exitFullscreen().catch(() => {});
        }
        return;
      }
      if (key === "f" || key === "F") {
        event.preventDefault();
        toggleFullscreen();
        return;
      }
      if (key === "r" || key === "R") {
        event.preventDefault();
        rotate();
        return;
      }
      if (key === "+" || key === "=") {
        event.preventDefault();
        zoomCenter(ZOOM_STEP);
        return;
      }
      if (key === "-" || key === "_") {
        event.preventDefault();
        zoomCenter(1 / ZOOM_STEP);
        return;
      }
      if (key === "0") {
        event.preventDefault();
        applyMode("fit");
        return;
      }
      if (key === "1") {
        event.preventDefault();
        applyMode("actual");
        return;
      }
      const pan = 40;
      if (key === "ArrowLeft") {
        event.preventDefault();
        update({ x: viewValue.current.x - pan });
      } else if (key === "ArrowRight") {
        event.preventDefault();
        update({ x: viewValue.current.x + pan });
      } else if (key === "ArrowUp") {
        event.preventDefault();
        update({ y: viewValue.current.y - pan });
      } else if (key === "ArrowDown") {
        event.preventDefault();
        update({ y: viewValue.current.y + pan });
      }
    },
    [applyMode, clearSelection, fallback, rotate, toggleFullscreen, update, zoomCenter],
  );

  const onPointerDown = React.useCallback((event) => {
    if (selectModeRef.current) return;
    if (event.button !== 0) return;
    const element = stageRef.current;
    if (element === null) return;
    suppressClickRef.current = false;
    dragRef.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      originX: viewValue.current.x,
      originY: viewValue.current.y,
      moved: false,
    };
    if (typeof element.setPointerCapture === "function") {
      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointers have no capture target.
      }
    }
  }, []);

  const onPointerMove = React.useCallback(
    (event) => {
      if (selectModeRef.current) return;
      const drag = dragRef.current;
      if (drag === null || drag.pointerId !== event.pointerId) return;
      const dx = event.clientX - drag.clientX;
      const dy = event.clientY - drag.clientY;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 3) {
        drag.moved = true;
        suppressClickRef.current = true;
      }
      setView((current) => settle({ ...current, x: drag.originX + dx, y: drag.originY + dy }));
    },
    [settle],
  );

  const onPointerUp = React.useCallback((event) => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (drag.moved) {
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    }
  }, []);

  const onStageDoubleClick = React.useCallback(
    (event) => {
      if (selectModeRef.current) return;
      const current = viewValue.current;
      const naturalSize = naturalValue.current;
      const stageSize = stageValue.current;
      if (naturalSize.w <= 0) return;
      const fit = fitScale("fit", naturalSize, stageSize, INSET, current.rotation);
      if (current.scale < 0.999) {
        const anchor = anchorOf(event.clientX, event.clientY);
        const center = zoomAround({ x: current.x, y: current.y }, anchor, 1, current.scale);
        setFitMode("manual");
        setView((value) => settle({ ...value, scale: 1, x: center.x, y: center.y }));
        return;
      }
      if (Math.abs(current.scale - fit) > 0.001) applyMode("fit");
      else applyMode("actual");
    },
    [anchorOf, applyMode, settle],
  );

  const onImageLoad = React.useCallback((event) => {
    const image = event.currentTarget;
    const width = image.naturalWidth || 0;
    const height = image.naturalHeight || 0;
    if (width <= 0 || height <= 0) {
      setState("failed");
      return;
    }
    setNatural({ w: width, h: height });
    setState("ready");
  }, []);

  const onImageError = React.useCallback(() => {
    epochRef.current += 1;
    runSeqRef.current += 1;
    if (controllerRef.current) controllerRef.current.cancel();
    selectModeRef.current = false;
    setNatural({ w: 0, h: 0 });
    setOcr(createInitialOcr());
    setOcrMode("browse");
    setState("failed");
  }, []);

  const exitSelectMode = React.useCallback(() => {
    selectModeRef.current = false;
    setOcrMode("browse");
    clearSelection();
  }, [clearSelection]);

  /**
   * Lazy OCR entry point. Cache first; only a miss prepares pixels and launches
   * the local worker. Every await is followed by an epoch/run stale check.
   */
  const startOcr = React.useCallback(async () => {
    const current = ocrRef.current;
    if (current.status === "preparing" || current.status === "recognizing") return;
    if (state !== "ready" || natural.w <= 0) return;
    if (current.status === "ready" && current.result?.tokens?.length) return;
    const epoch = epochRef.current;
    const run = ++runSeqRef.current;
    const isStale = () => epoch !== epochRef.current || run !== runSeqRef.current;
    selectModeRef.current = false;
    setOcrMode("browse");
    clearSelection();
    setCopyState("idle");
    setOcr({ status: "preparing", progress: 0, result: null, errorCode: null });

    try {
      const hash = await hashBytes(data);
      if (isStale()) return;
      const key = buildCacheKey({ hash });
      const cached = await cache.get(key, hash);
      if (isStale()) return;
      if (cached) {
        if (cached.tokens.length > 0) {
          setOcr({ status: "ready", progress: 100, result: cached, errorCode: null });
          setOcrMode("select");
          selectModeRef.current = true;
        } else {
          setOcr({ status: "empty", progress: 100, result: cached, errorCode: null });
        }
        return;
      }

      const image = imgRef.current;
      if (!image) throw new PreparationError("PREP_FAILED", "The image element is unavailable.");
      const prepared = await prepareOcrInput(image, { maxDim: MAX_OCR_DIM });
      if (isStale()) return;

      if (!controllerRef.current) {
        controllerRef.current = controllerFactory
          ? controllerFactory()
          : new OcrController({
              assetBase: resolveAssetBase(),
              timeoutMs: timeoutForDevice(),
            });
      }

      const raw = await controllerRef.current.recognize(prepared.blob, {
        onProgress: (message) => {
          if (isStale()) return;
          const recognizing = /recognizing\s+text|recognizing/i.test(String(message.status || ""));
          const percent = clampProgress(Number(message.progress) * 100);
          setOcr((previous) => {
            if (previous.status !== "preparing" && previous.status !== "recognizing") return previous;
            const nextStatus = recognizing ? "recognizing" : "preparing";
            if (previous.status === nextStatus && previous.progress === percent) return previous;
            return { ...previous, status: nextStatus, progress: percent, errorCode: null };
          });
        },
      });
      if (isStale()) return;

      const result = normalizeTesseractResult(raw, {
        hash,
        mime: mediaType || "application/octet-stream",
        width: prepared.originalWidth,
        height: prepared.originalHeight,
        ocrWidth: prepared.ocrWidth,
        ocrHeight: prepared.ocrHeight,
        languages: OCR_LANGUAGE_LIST,
        engineVersion: OCR_ENGINE_VERSION,
      });
      // Write asynchronously; quota/private-mode failures are ignored.
      void cache.put(key, result).catch(() => {});
      if (result.tokens.length > 0) {
        setOcr({ status: "ready", progress: 100, result, errorCode: null });
        selectModeRef.current = true;
        setOcrMode("select");
      } else {
        setOcr({ status: "empty", progress: 100, result, errorCode: null });
        setOcrMode("browse");
      }
    } catch (error) {
      if (isStale()) return;
      if (error?.code === "CANCELLED") return;
      const rawCode = typeof error?.code === "string" ? error.code : "WORKER";
      const errorCode =
        rawCode === "TIMEOUT" || rawCode === "ASSET" || rawCode === "TOO_LARGE" || rawCode === "PREP_FAILED"
          ? rawCode
          : "WORKER";
      selectModeRef.current = false;
      setOcr({ status: "error", progress: 0, result: null, errorCode });
      setOcrMode("browse");
    }
  }, [cache, clearSelection, controllerFactory, data, mediaType, natural.h, natural.w, state]);

  const onSelectClick = React.useCallback(() => {
    const current = ocrRef.current;
    if (current.status === "preparing" || current.status === "recognizing" || current.status === "empty") return;
    if (current.status === "ready" && current.result?.tokens?.length) {
      if (selectModeRef.current) {
        exitSelectMode();
      } else {
        selectModeRef.current = true;
        setOcrMode("select");
      }
      return;
    }
    if (current.status === "error") return;
    void startOcr();
  }, [exitSelectMode, startOcr]);

  const onCopyAll = React.useCallback(async () => {
    const result = ocrRef.current.result;
    if (!result || typeof result.text !== "string" || result.text.trim() === "") return;
    const ok = await copyTextToClipboard(result.text);
    showCopyFeedback(ok ? "copied" : "failed");
  }, [showCopyFeedback]);

  // Intercept only selections inside our transparent overlay. We normalize
  // OCR whitespace (CJK segmentation, Latin spaces) and otherwise let native
  // browser selection/copy work untouched. Works for mouse and touch menus.
  React.useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const onCopy = (event) => {
      if (ocrRef.current.status !== "ready") return;
      const root = overlayRef.current;
      if (!root) return;
      const selection = window.getSelection?.();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return;
      const range = selection.getRangeAt(0);
      const inside = (node) => node !== null && node !== undefined && (node === root || root.contains(node));
      const common = range.commonAncestorContainer;
      if (!inside(common) && !(inside(selection.anchorNode) && inside(selection.focusNode))) return;
      const text = normalizeCopiedText(selection.toString());
      if (text === "") return;
      if (event.clipboardData) {
        event.clipboardData.setData("text/plain", text);
        event.preventDefault();
        showCopyFeedback("copied");
      }
    };
    document.addEventListener("copy", onCopy, true);
    return () => document.removeEventListener("copy", onCopy, true);
  }, [showCopyFeedback]);

  const percent = Math.round(view.scale * 100);
  const isFullscreen = fullscreen || fallback;
  const metaParts = [];
  if (natural.w > 0) metaParts.push(natural.w + " × " + natural.h);
  const formattedSize = formatBytes(size);
  if (formattedSize !== "") metaParts.push(formattedSize);
  const metaText = metaParts.join(" · ");

  return (
    <div
      ref={rootRef}
      data-dsh-image-text-select="true"
      data-its-viewer="true"
      data-its-state={state}
      data-its-ocr-status={ocr.status}
      data-its-ocr-mode={ocrMode}
      data-its-debug={debug ? "true" : "false"}
      data-its-fullscreen={isFullscreen ? "true" : "false"}
      data-fullscreen={isFullscreen ? "true" : "false"}
      data-fallback-fullscreen={fallback ? "true" : "false"}
      tabIndex={0}
      role="group"
      aria-label={t("preview")}
      onKeyDown={handleKey}
    >
      <OcrToolbar
        t={t}
        status={ocr.status}
        mode={ocrMode}
        progress={ocr.progress}
        result={ocr.result}
        errorCode={ocr.errorCode}
        copyState={copyState}
        onSelect={onSelectClick}
        onCopyAll={onCopyAll}
        onRetry={() => void startOcr()}
        debug={debug}
        imageReady={state === "ready"}
      />
      <div
        ref={stageRef}
        className="dsh-ip-stage"
        data-its-stage="true"
        data-preview-image-stage="true"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onStageDoubleClick}
      >
        {state === "loading" ? (
          <p className="dsh-ip-status" data-its-image-status="loading">
            {t("loading")}
          </p>
        ) : null}
        {state === "failed" ? (
          <p className="dsh-ip-status dsh-ip-error" role="alert" data-its-image-status="failed">
            {t("failed")}
          </p>
        ) : null}
        <div
          className="dsh-ip-frame"
          data-its-frame="true"
          data-preview-image-frame="true"
          style={{
            width: natural.w > 0 ? natural.w + "px" : "0px",
            height: natural.h > 0 ? natural.h + "px" : "0px",
            transform:
              "translate(-50%, -50%) translate(" +
              view.x +
              "px, " +
              view.y +
              "px) rotate(" +
              view.rotation +
              "deg) scale(" +
              view.scale +
              ")",
            visibility: state === "ready" ? "visible" : "hidden",
          }}
        >
          <img
            ref={imgRef}
            className="dsh-ip-image"
            data-its-image="true"
            data-preview-image-img="true"
            src={src}
            alt={name ? fillTemplate(t("imageAlt"), { name }) : t("image")}
            draggable={false}
            decoding="async"
            onLoad={onImageLoad}
            onError={onImageError}
          />
          {state === "ready" && ocr.result && ocr.result.tokens.length > 0 ? (
            <div ref={overlayRef} style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
              <SelectableOverlay result={ocr.result} debug={debug} label={t("ocrOverlay")} />
            </div>
          ) : null}
        </div>
      </div>
      <div
        className="dsh-ip-toolbar"
        data-preview-image-control="true"
        role="toolbar"
        aria-label={t("controls")}
        title={t("hint")}
      >
        <span className="dsh-ip-meta" data-its-meta="true">
          {metaText}
        </span>
        <div className="dsh-ip-group">
          {toolbarButton({
            keyName: "out",
            action: "zoom-out",
            label: t("zoomOut"),
            onClick: () => zoomCenter(1 / ZOOM_STEP),
            children: iconMinus(),
          })}
          <button
            type="button"
            className="dsh-ip-percent"
            data-preview-image-control="true"
            data-action="zoom-percent"
            title={t("actualSize")}
            aria-label={fillTemplate(t("zoomValue"), { percent })}
            onClick={() => applyMode("actual")}
          >
            {percent}%
          </button>
          {toolbarButton({
            keyName: "in",
            action: "zoom-in",
            label: t("zoomIn"),
            onClick: () => zoomCenter(ZOOM_STEP),
            children: iconPlus(),
          })}
        </div>
        <div className="dsh-ip-group">
          {toolbarButton({
            keyName: "fit",
            action: "fit",
            label: t("fit"),
            active: fitMode === "fit",
            onClick: () => applyMode("fit"),
            children: iconFit(),
          })}
          {toolbarButton({
            keyName: "fit-width",
            action: "fit-width",
            label: t("fitWidth"),
            active: fitMode === "fit-width",
            onClick: () => applyMode("fit-width"),
            children: iconFitWidth(),
          })}
          {toolbarButton({
            keyName: "actual",
            action: "actual-size",
            label: t("actualSize"),
            active: fitMode === "actual",
            onClick: () => applyMode("actual"),
            text: true,
            children: "1:1",
          })}
        </div>
        <div className="dsh-ip-group">
          {toolbarButton({
            keyName: "rotate",
            action: "rotate",
            label: t("rotate"),
            onClick: rotate,
            children: iconRotate(),
          })}
          {toolbarButton({
            keyName: "fullscreen",
            action: "fullscreen",
            label: isFullscreen ? t("exitFullscreen") : t("fullscreen"),
            active: isFullscreen,
            onClick: toggleFullscreen,
            children: iconFullscreen(),
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * Right-sidebar document body: turn borrowed complete bytes into a private
 * Blob URL and hand it to the enhanced viewer. Original bytes are never changed.
 */
export function ImageDocumentBody(props) {
  const { content, resourceAddress, t } = props;
  const meta =
    typeof props.useResource === "function" ? props.useResource(resourceAddress) : { value: undefined };
  const path = resourceAddress;
  const name =
    meta?.value && typeof meta.value.absolutePath === "string" && meta.value.absolutePath !== ""
      ? fileNameOf(meta.value.absolutePath)
      : fileNameOf(path);
  const data = content !== undefined && content.kind === "bytes" ? content.data : undefined;
  const mediaType = mediaTypeOf(path);
  const [source, setSource] = React.useState({ url: "", data: null });
  const [failed, setFailed] = React.useState(false);

  React.useLayoutEffect(() => {
    if (data === undefined || mediaType === undefined) {
      setSource({ url: "", data: null });
      return undefined;
    }
    let url = "";
    try {
      url = URL.createObjectURL(new Blob([data], { type: mediaType }));
    } catch {
      setFailed(true);
      setSource({ url: "", data: null });
      return undefined;
    }
    setFailed(false);
    setSource({ url, data });
    return () => {
      if (url !== "") URL.revokeObjectURL(url);
    };
  }, [data, mediaType]);

  if (data === undefined) {
    return (
      <div
        data-dsh-image-text-select="true"
        data-its-body="true"
        data-its-image-state="waiting"
        style={{ display: "flex", flex: "1 1 auto", minHeight: 0, position: "relative" }}
      >
        <p className="dsh-ip-status">{t("waiting")}</p>
      </div>
    );
  }
  if (mediaType === undefined) {
    return (
      <div
        data-dsh-image-text-select="true"
        data-its-body="true"
        data-its-image-state="unsupported"
        style={{ display: "flex", flex: "1 1 auto", minHeight: 0, position: "relative" }}
      >
        <p className="dsh-ip-status dsh-ip-error" role="alert">
          {t("unsupported")}
        </p>
      </div>
    );
  }
  if (failed) {
    return (
      <div
        data-dsh-image-text-select="true"
        data-its-body="true"
        data-its-image-state="failed"
        style={{ display: "flex", flex: "1 1 auto", minHeight: 0, position: "relative" }}
      >
        <p className="dsh-ip-status dsh-ip-error" role="alert">
          {t("failed")}
        </p>
      </div>
    );
  }
  if (source.url === "") {
    return (
      <div
        data-dsh-image-text-select="true"
        data-its-body="true"
        data-its-image-state="loading"
        style={{ display: "flex", flex: "1 1 auto", minHeight: 0, position: "relative" }}
      >
        <p className="dsh-ip-status">{t("loading")}</p>
      </div>
    );
  }
  const byteSize = meta?.value && typeof meta.value.bytes === "number" ? meta.value.bytes : undefined;
  return (
    <div
      data-dsh-image-text-select="true"
      data-its-body="true"
      data-its-image-state="ready"
      style={{ display: "flex", flex: "1 1 auto", minHeight: 0, minWidth: 0, height: "100%" }}
    >
      <ImageViewer
        src={source.url}
        data={data}
        mediaType={mediaType}
        name={name}
        size={byteSize}
        t={t}
      />
    </div>
  );
}
