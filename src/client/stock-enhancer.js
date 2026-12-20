/**
 * Invisible OCR enhancer for DSH's built-in image preview.
 *
 * This module intentionally does not register a document renderer, a slot, a
 * wrapper component, or any toolbar/menu. The stock ImageBody remains the
 * rendered viewer and continues to own its DOM, appearance, gestures, and
 * right-click target. We observe mounted stock images, run local OCR
 * automatically in a warm worker, and append a transparent native-selection
 * text layer only after recognition succeeds.
 */
import { buildCacheKey, resultCache } from "./cache.js";
import { normalizeCopiedText } from "./copy.js";
import {
  DEBUG_GLOBAL,
  DIAGNOSTICS_GLOBAL,
  MAX_OCR_DIM,
  OCR_ENGINE_VERSION,
  resolveAssetBase,
  timeoutForDevice,
} from "./constants.js";
import {
  DEFAULT_ACTIVE_LANGUAGES,
  LANGUAGE_CATALOG,
  computeLanguageSet,
} from "../host/catalog.js";
import { clampProgress } from "./geometry.js";
import { hashBytes } from "./hash.js";
import { prepareOcrInput, PreparationError } from "./image-preprocess.js";
import { isPoorOcrResult, mapDetectedScript } from "./language-detection.js";
import { normalizeTesseractResult } from "./normalize-result.js";
import { OcrController } from "./ocr-controller.js";
import { OsdDetector } from "./osd-detector.js";
import {
  STOCK_IMAGE_SELECTOR,
  computeRotationLayout,
  createOverlayElement,
  forwardContextMenuEvent,
} from "./overlay.js";

const PAN_STEP = 40;
const SILENT_RETRY_MS = 1500;
const SURFACE_ROTATION_PROPS = ["width", "height", "max-width", "max-height"];
const IMAGE_ROTATION_PROPS = [
  "position",
  "left",
  "top",
  "width",
  "height",
  "max-width",
  "max-height",
  "transform",
  "transform-origin",
];

export function isImageReady(img) {
  return Boolean(img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0);
}

/** Visibility check for reading-layout state; hidden tab bodies stay idle. */
export function isVisibleImage(img, getStyle = globalThis.getComputedStyle) {
  if (!img || !img.isConnected) return false;
  try {
    const rect = img.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return false;
    const style = typeof getStyle === "function" ? getStyle(img) : null;
    if (style && (style.display === "none" || style.visibility === "hidden")) return false;
    return true;
  } catch {
    return false;
  }
}

function isEditableTarget(target) {
  const element = target && target.nodeType === 1 ? target : target?.parentElement;
  if (!element || typeof element.closest !== "function") return false;
  return element.closest("input, textarea, select, [contenteditable='true'], [role='textbox']") !== null;
}

function overlayOf(node, selector = ".dsh-its-overlay") {
  const element = node && node.nodeType === 1 ? node : node?.parentElement;
  if (!element || typeof element.closest !== "function") return null;
  return element.closest(selector);
}

function readDebugFlag(win) {
  try {
    if (win?.[DEBUG_GLOBAL] === true) return true;
    return new URLSearchParams(win?.location?.search || "").get("itsDebug") === "1";
  } catch {
    return false;
  }
}

/**
 * @param {object} [options] test seams only; production uses browser globals.
 * @returns {{start: () => (() => void), stop: () => void, scan: () => void, diagnostics: object}}
 */
export function createStockOcrEnhancer(options = {}) {
  const doc = options.document ?? globalThis.document;
  const win = options.window ?? doc?.defaultView ?? globalThis.window;
  const getStyle =
    options.getComputedStyle ?? (typeof win?.getComputedStyle === "function" ? win.getComputedStyle.bind(win) : globalThis.getComputedStyle);
  const fetchImpl = options.fetch ?? (typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : null);
  const ResizeObserverImpl = options.ResizeObserver ?? win?.ResizeObserver ?? globalThis.ResizeObserver;
  const MutationObserverImpl = options.MutationObserver ?? win?.MutationObserver ?? globalThis.MutationObserver;
  const raf =
    options.requestAnimationFrame ??
    (typeof win?.requestAnimationFrame === "function" ? win.requestAnimationFrame.bind(win) : null);
  const caf =
    options.cancelAnimationFrame ??
    (typeof win?.cancelAnimationFrame === "function" ? win.cancelAnimationFrame.bind(win) : null);
  const setTimer = options.setTimeout ?? win?.setTimeout?.bind(win) ?? globalThis.setTimeout.bind(globalThis);
  const clearTimer = options.clearTimeout ?? win?.clearTimeout?.bind(win) ?? globalThis.clearTimeout.bind(globalThis);
  const cache = options.cache ?? resultCache;
  const debug = options.debug ?? readDebugFlag(win);
  const languageSettings = options.languageSettings ?? null;
  const offerCenter = options.offerCenter ?? null;
  const languageSetFromSnapshot = (snapshot) =>
    computeLanguageSet(
      LANGUAGE_CATALOG,
      Array.isArray(snapshot?.active) ? snapshot.active : DEFAULT_ACTIVE_LANGUAGES,
    );
  let languageSet = options.languageSet ?? languageSetFromSnapshot(languageSettings?.getSnapshot?.());
  let languageReady = !languageSettings || Boolean(languageSettings.getSnapshot?.().loaded);
  let languageEpoch = 0;
  let unsubscribeLanguage = null;

  const diagnostics = {
    imagesSeen: 0,
    jobsStarted: 0,
    cacheHits: 0,
    cacheMisses: 0,
    cacheWrites: 0,
    controllersCreated: 0,
    recognitionsStarted: 0,
    recognitionsSucceeded: 0,
    overlaysMounted: 0,
    errors: 0,
    languageChanges: 0,
    detectionsStarted: 0,
    detectionsSucceeded: 0,
    detectionsFailed: 0,
    detectionsCancelled: 0,
    detectionCacheHits: 0,
    offersShown: 0,
    offersAccepted: 0,
    offersDeclined: 0,
    offersSnoozed: 0,
    autoDownloadsStarted: 0,
    offerErrors: 0,
    activeLanguages: [...languageSet.codes],
    activeLanguageFingerprint: languageSet.fingerprint,
  };
  if (offerCenter && typeof offerCenter.attachDiagnostics === "function") {
    offerCenter.attachDiagnostics(diagnostics);
  }

  const sessions = new Set();
  const sessionsByImg = new Map();
  const overlaySessions = new WeakMap();
  const pending = new Map();
  let controller = null;
  let activeJob = null;
  let observer = null;
  let started = false;
  let stopped = false;
  let scanQueued = false;
  let offerDetectionEnabled = languageSettings
    ? languageSettings.getSnapshot?.().offerMissingLanguagePacks !== false
    : false;
  let activeDetection = null;
  let pendingDetection = null;
  let detectionEpoch = 0;
  const detectionCache = new Map();
  const DETECTION_CACHE_LIMIT = 64;
  const osdDetector = options.osdDetector !== undefined
    ? options.osdDetector
    : (offerCenter
        ? new OsdDetector({
            assetBase: resolveAssetBase(win?.location, doc, win),
          })
        : null);

  function publish(session) {
    const surface = session.surface;
    if (!surface || !surface.isConnected) return;
    surface.dataset.dshItsOcrStatus = session.status;
    if (session.status === "preparing" || session.status === "recognizing") {
      surface.dataset.dshItsOcrProgress = String(Math.round(clampProgress(session.progress)));
    } else {
      surface.removeAttribute("data-dsh-its-ocr-progress");
    }
  }

  function cancelScheduled(session) {
    const ticket = session.scheduled;
    if (!ticket) return;
    ticket.cancelled = true;
    if (ticket.raf1 && typeof caf === "function") caf(ticket.raf1);
    if (ticket.raf2 && typeof caf === "function") caf(ticket.raf2);
    if (ticket.timer) clearTimer(ticket.timer);
    session.scheduled = null;
  }

  function scheduleRetry(session) {
    if (session.autoRetries >= 1 || session.retryTimer) return;
    session.autoRetries += 1;
    session.retryTimer = setTimer(() => {
      session.retryTimer = 0;
      if (stopped || session.disposed || session.status !== "error") return;
      if (!isImageReady(session.img) || !isVisibleImage(session.img, getStyle)) return;
      session.status = "idle";
      session.progress = 0;
      publish(session);
      requestOcr(session);
    }, SILENT_RETRY_MS);
  }

  function removeOverlay(session) {
    if (!session.overlay) return;
    const overlay = session.overlay;
    session.overlay = null;
    session.overlayResult = null;
    overlaySessions.delete(overlay);
    try {
      overlay.remove();
    } catch {
      // Detached already.
    }
  }

  function updateOverlayGeometry(session, layoutOverride) {
    const overlay = session.overlay;
    const img = session.img;
    if (!overlay || !img) return;
    const naturalWidth = Number(img.naturalWidth) || Number(session.result?.source?.width) || 0;
    const naturalHeight = Number(img.naturalHeight) || Number(session.result?.source?.height) || 0;
    if (!(naturalWidth > 0) || !(naturalHeight > 0)) return;
    overlay.style.width = `${naturalWidth}px`;
    overlay.style.height = `${naturalHeight}px`;
    overlay.style.left = "0px";
    overlay.style.top = "0px";
    overlay.style.transformOrigin = "0 0";
    if (session.rotation !== 0) {
      const layout = layoutOverride ?? session.lastLayout;
      if (!layout) return;
      overlay.style.transform = layout.overlayTransform;
      return;
    }
    const rect = img.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    overlay.style.transform = `scale(${rect.width / naturalWidth}, ${rect.height / naturalHeight})`;
  }

  function ensureOverlay(session, result) {
    if (!doc || session.overlayResult === result && session.overlay) {
      updateOverlayGeometry(session);
      return;
    }
    removeOverlay(session);
    const overlay = createOverlayElement(result, {
      document: doc,
      debug,
      label: options.overlayLabel ?? "Recognized image text",
    });
    if (!overlay) return;
    overlay.addEventListener("contextmenu", (event) => {
      forwardContextMenuEvent(session, event, win);
    });
    session.overlay = overlay;
    session.overlayResult = result;
    overlaySessions.set(overlay, session);
    // Keep the overlay out of scroll-overflow layout until its first real
    // transform is installed. Without this, a natural-size overlay appended
    // to a fit-width stock surface can briefly create scrollbars, shrink the
    // stock image by the scrollbar width, and freeze a stale transform.
    overlay.style.transform = "scale(0)";
    overlay.style.display = "none";
    session.surface.appendChild(overlay);
    diagnostics.overlaysMounted += 1;
    updateOverlayGeometry(session);
    overlay.style.display = "";
    if (typeof raf === "function") {
      raf(() => {
        if (!session.disposed) updateOverlayGeometry(session);
      });
    }
  }

  function publishResult(session, result) {
    session.result = result;
    session.progress = 100;
    const hasTokens = Array.isArray(result?.tokens) && result.tokens.length > 0;
    if (!hasTokens) {
      removeOverlay(session);
      session.status = "empty";
      publish(session);
      return;
    }
    session.status = "ready";
    publish(session);
    ensureOverlay(session, result);
  }

  function desiredUnrotatedWidth(session) {
    const img = session.img;
    const naturalWidth = Number(img.naturalWidth) || 0;
    if (!(naturalWidth > 0)) return 0;
    const mode = session.viewerSection.getAttribute("data-document-zoom-mode") || "fit-width";
    if (mode === "fixed") {
      let zoom = Number.parseFloat(session.viewerSection.style.getPropertyValue("--document-zoom"));
      if (!Number.isFinite(zoom) || zoom <= 0) {
        try {
          zoom = Number.parseFloat(getStyle(session.viewerSection).getPropertyValue("--document-zoom"));
        } catch {
          zoom = 1;
        }
      }
      if (!Number.isFinite(zoom) || zoom <= 0) zoom = 1;
      return naturalWidth * zoom;
    }
    // Stock fit-width resolves the surface to min(intrinsic width, frame
    // content width). Read the real frame box (fractional CSS pixels) so a
    // rotated surface lands exactly on the stock fit calculation.
    let available = 0;
    try {
      const frame = session.stockFrame;
      const style = getStyle(frame);
      const paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
      const paddingRight = Number.parseFloat(style.paddingRight) || 0;
      available = frame.getBoundingClientRect().width - paddingLeft - paddingRight;
    } catch {
      available = 0;
    }
    return available > 0 ? Math.min(naturalWidth, available) : naturalWidth;
  }

  function applyRotationLayout(session) {
    const img = session.img;
    if (!img || session.rotation === 0) {
      updateOverlayGeometry(session);
      return;
    }
    const naturalWidth = Number(img.naturalWidth) || 0;
    const naturalHeight = Number(img.naturalHeight) || 0;
    if (!(naturalWidth > 0) || !(naturalHeight > 0)) return;
    const width = desiredUnrotatedWidth(session);
    if (!(width > 0)) return;
    const height = width * (naturalHeight / naturalWidth);
    const layout = computeRotationLayout({
      width,
      height,
      naturalWidth,
      naturalHeight,
      rotation: session.rotation,
    });
    const key = `${layout.rotation}|${layout.width.toFixed(4)}|${layout.height.toFixed(4)}`;
    const surface = session.surface;
    if (session.lastLayoutKey !== key) {
      session.lastLayoutKey = key;
      // The stock CSS still owns every normal state. These inline dimensions
      // exist only while the R-rotation enhancement is active, swapping the
      // layout box for quarter turns and giving the scrollport the right size.
      surface.style.width = `${layout.surfaceWidth}px`;
      surface.style.height = `${layout.surfaceHeight}px`;
      surface.style.maxWidth = "none";
      surface.style.maxHeight = "none";
      img.style.position = "absolute";
      img.style.left = `${layout.left}px`;
      img.style.top = `${layout.top}px`;
      img.style.width = `${layout.width}px`;
      img.style.height = `${layout.height}px`;
      img.style.maxWidth = "none";
      img.style.maxHeight = "none";
      img.style.transformOrigin = "center center";
      img.style.transform = layout.imgTransform;
    }
    session.lastLayout = layout;
    surface.dataset.dshItsRotation = String(layout.rotation);
    updateOverlayGeometry(session, layout);
  }

  function clearRotationStyles(session) {
    session.rotation = 0;
    session.lastLayoutKey = "";
    session.lastLayout = null;
    const surface = session.surface;
    const img = session.img;
    if (surface) {
      for (const prop of SURFACE_ROTATION_PROPS) surface.style.removeProperty(prop);
      surface.dataset.dshItsRotation = "0";
    }
    if (img) {
      for (const prop of IMAGE_ROTATION_PROPS) img.style.removeProperty(prop);
    }
    updateOverlayGeometry(session);
  }

  function rotateSession(session) {
    const next = (session.rotation + 90) % 360;
    if (next === 0) {
      clearRotationStyles(session);
      return;
    }
    session.rotation = next;
    applyRotationLayout(session);
  }

  function handleLayout(session) {
    if (session.disposed) return;
    if (session.rotation !== 0) applyRotationLayout(session);
    else updateOverlayGeometry(session);
    if (session.status === "idle" && isImageReady(session.img) && isVisibleImage(session.img, getStyle)) {
      scheduleOcr(session);
    }
  }

  function applyFullscreenState(session) {
    const viewer = session.viewerSection;
    if (!viewer) return;
    const native = doc.fullscreenElement === viewer;
    if (native) session.fallback = false;
    const active = native || session.fallback;
    if (active) viewer.dataset.dshItsFullscreen = "true";
    else viewer.removeAttribute("data-dsh-its-fullscreen");
    if (session.fallback) viewer.dataset.dshItsFallbackFullscreen = "true";
    else viewer.removeAttribute("data-dsh-its-fallback-fullscreen");
  }

  function syncFullscreen() {
    for (const session of sessions) applyFullscreenState(session);
  }

  function toggleFullscreen(session) {
    if (session.disposed) return;
    const viewer = session.viewerSection;
    if (session.fallback) {
      session.fallback = false;
      applyFullscreenState(session);
      return;
    }
    if (doc.fullscreenElement === viewer) {
      try {
        const result = doc.exitFullscreen?.();
        if (result && typeof result.catch === "function") result.catch(() => {});
      } catch {
        // The fullscreenchange event remains authoritative.
      }
      return;
    }
    if (viewer && typeof viewer.requestFullscreen === "function") {
      try {
        const request = viewer.requestFullscreen();
        if (request && typeof request.catch === "function") {
          request.catch(() => {
            if (session.disposed) return;
            session.fallback = true;
            applyFullscreenState(session);
          });
        }
      } catch {
        session.fallback = true;
        applyFullscreenState(session);
      }
      return;
    }
    session.fallback = true;
    applyFullscreenState(session);
  }

  function controlButtons(session) {
    const controls = session.viewerSection?.querySelector?.("[data-document-zoom-controls]");
    if (!controls) return null;
    const buttons = controls.querySelectorAll("button");
    if (!buttons || buttons.length < 3) return null;
    return { out: buttons[0], menu: buttons[1], into: buttons[2] };
  }

  function nudgeStockZoom(session, direction) {
    const buttons = controlButtons(session);
    if (!buttons) return false;
    const target = direction > 0 ? buttons.into : buttons.out;
    if (!target || target.disabled) return false;
    target.click();
    return true;
  }

  /**
   * Use the stock zoom controls' own dropdown for 0 (fit width) and 1 (100%).
   * This preserves the stock store and measured fit on every viewport size;
   * the plugin never paints a menu or sets zoom state itself.
   */
  function chooseStockZoom(session, choice) {
    const buttons = controlButtons(session);
    if (!buttons || !buttons.menu) return false;
    try {
      buttons.menu.click();
    } catch {
      return false;
    }
    let attempts = 0;
    const selectEntry = () => {
      if (stopped || session.disposed) return;
      // Scope to the zoom dropdown itself. Other app menus (for example the
      // composer's model picker) can also be present in the DOM with
      // role="menuitem" nodes that precede this portal.
      const menus = [...doc.querySelectorAll('[role="menu"]')];
      const zoomMenu =
        menus.find((menu) => {
          const labels = [...menu.querySelectorAll('[role="menuitem"]')].map((entry) =>
            String(entry.textContent || "").trim(),
          );
          return labels.length >= 2 && labels.every((label) => /^\d+\s*%$/.test(label) || !/%$/.test(label)) &&
            labels.filter((label) => /^\d+\s*%$/.test(label)).length >= 2;
        }) ?? null;
      const entries = zoomMenu ? [...zoomMenu.querySelectorAll('[role="menuitem"]')] : [];
      let target = null;
      if (choice === "fit") {
        target = entries.find((entry) => !/^\d+\s*%$/.test(String(entry.textContent || "").trim())) ?? entries[0] ?? null;
      } else {
        target = entries.find((entry) => /^100\s*%/.test(String(entry.textContent || "").trim())) ?? null;
      }
      if (target) {
        target.click();
        return;
      }
      attempts += 1;
      if (attempts < 20) setTimer(selectEntry, 16);
    };
    setTimer(selectEntry, 0);
    return true;
  }

  function findSessionForKeyboard(event) {
    const target = event.target;
    const targetOverlay = overlayOf(target);
    if (targetOverlay) {
      const direct = overlaySessions.get(targetOverlay);
      if (direct) return direct;
    }
    let selection = null;
    try {
      selection = win?.getSelection?.() ?? doc.getSelection?.() ?? null;
    } catch {
      selection = null;
    }
    if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
      const anchorOverlay = overlayOf(selection.anchorNode);
      if (anchorOverlay && overlaySessions.has(anchorOverlay)) return overlaySessions.get(anchorOverlay);
    }
    const targetElement = target && target.nodeType === 1 ? target : target?.parentElement;
    const viewer = targetElement?.closest?.("[data-document-zoom-frame]");
    if (viewer) {
      for (const session of sessions) {
        if (!session.disposed && session.viewerSection === viewer) return session;
      }
    }
    if (doc.fullscreenElement) {
      for (const session of sessions) {
        if (!session.disposed && session.viewerSection === doc.fullscreenElement) return session;
      }
    }
    for (const session of sessions) {
      if (!session.disposed && session.fallback) return session;
    }
    return null;
  }

  function onKeyDown(event) {
    if (stopped || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key;
    if (
      key !== "Escape" &&
      key !== "f" &&
      key !== "F" &&
      key !== "r" &&
      key !== "R" &&
      key !== "+" &&
      key !== "=" &&
      key !== "-" &&
      key !== "_" &&
      key !== "0" &&
      key !== "1" &&
      key !== "ArrowLeft" &&
      key !== "ArrowRight" &&
      key !== "ArrowUp" &&
      key !== "ArrowDown"
    ) {
      return;
    }
    if (isEditableTarget(event.target)) return;
    const session = findSessionForKeyboard(event);
    if (!session || session.disposed) return;
    if (event.repeat && /^[fFrR01]$/.test(key)) return;

    if (key === "Escape") {
      if (session.fallback) {
        event.preventDefault();
        session.fallback = false;
        applyFullscreenState(session);
      } else if (doc.fullscreenElement === session.viewerSection) {
        event.preventDefault();
        try {
          const result = doc.exitFullscreen?.();
          if (result && typeof result.catch === "function") result.catch(() => {});
        } catch {
          // Browser owns the final state.
        }
      }
      return;
    }
    if (key === "f" || key === "F") {
      event.preventDefault();
      toggleFullscreen(session);
      return;
    }
    if (key === "r" || key === "R") {
      event.preventDefault();
      rotateSession(session);
      return;
    }
    if (key === "+" || key === "=") {
      if (nudgeStockZoom(session, 1)) event.preventDefault();
      return;
    }
    if (key === "-" || key === "_") {
      if (nudgeStockZoom(session, -1)) event.preventDefault();
      return;
    }
    if (key === "0") {
      if (chooseStockZoom(session, "fit")) event.preventDefault();
      return;
    }
    if (key === "1") {
      if (chooseStockZoom(session, "actual")) event.preventDefault();
      return;
    }
    const scrollport = session.scrollport;
    if (!scrollport) return;
    let dx = 0;
    let dy = 0;
    if (key === "ArrowLeft") dx = -PAN_STEP;
    else if (key === "ArrowRight") dx = PAN_STEP;
    else if (key === "ArrowUp") dy = -PAN_STEP;
    else if (key === "ArrowDown") dy = PAN_STEP;
    event.preventDefault();
    scrollport.scrollLeft += dx;
    scrollport.scrollTop += dy;
  }

  function onCopy(event) {
    if (stopped) return;
    let selection = null;
    try {
      selection = win?.getSelection?.() ?? doc.getSelection?.() ?? null;
    } catch {
      return;
    }
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    const commonOverlay = overlayOf(range.commonAncestorContainer);
    const anchorOverlay = overlayOf(selection.anchorNode);
    const focusOverlay = overlayOf(selection.focusNode);
    if (!commonOverlay && !(anchorOverlay && focusOverlay)) return;
    const text = normalizeCopiedText(selection.toString());
    if (text === "") return;
    if (event.clipboardData) {
      event.clipboardData.setData("text/plain", text);
      event.preventDefault();
    }
  }

  function getController() {
    if (controller) return controller;
    if (options.controller && typeof options.controller === "object") {
      controller = options.controller;
    } else if (typeof options.controllerFactory === "function") {
      controller = options.controllerFactory();
    } else {
      controller = new OcrController({
        assetBase: resolveAssetBase(win?.location, doc, win),
        languageSet,
        timeoutMs: timeoutForDevice(win?.navigator),
      });
    }
    diagnostics.controllersCreated += 1;
    return controller;
  }

  function isSessionActive(session) {
    return (
      !stopped &&
      !session.disposed &&
      session.img?.isConnected === true &&
      isImageReady(session.img) &&
      isVisibleImage(session.img, getStyle)
    );
  }

  function cancelActiveJob(job) {
    if (!job || job !== activeJob) return;
    job.cancelled = true;
    activeJob = null;
    try {
      if (controller && typeof controller.cancel === "function") controller.cancel();
    } catch {
      // A failed worker was already dropped by the controller.
    }
    const session = job.session;
    if (!session.disposed) {
      session.status = "idle";
      session.progress = 0;
      publish(session);
    }
  }

  function rememberDetection(key, code) {
    if (detectionCache.has(key)) detectionCache.delete(key);
    detectionCache.set(key, code);
    while (detectionCache.size > DETECTION_CACHE_LIMIT) {
      detectionCache.delete(detectionCache.keys().next().value);
    }
  }

  function cancelActiveDetection() {
    detectionEpoch += 1;
    pendingDetection = null;
    if (!activeDetection) return;
    const detection = activeDetection;
    activeDetection = null;
    detection.cancelled = true;
    try {
      osdDetector?.cancel?.();
    } catch {
      // The detection task also checks its epoch after every await.
    }
  }

  function cancelDetectionForSession(session) {
    if (activeDetection?.session === session) cancelActiveDetection();
    else if (pendingDetection?.session === session) pendingDetection = null;
  }

  function submitLanguageCandidate(code, hash, languageFingerprint) {
    if (!offerCenter || !languageSettings || stopped) return;
    const snapshot = languageSettings.getSnapshot?.();
    if (!snapshot || snapshot.offerMissingLanguagePacks !== true) return;
    const entry = Array.isArray(snapshot.catalog)
      ? snapshot.catalog.find((candidate) => candidate.code === code)
      : null;
    if (!entry) return;
    offerCenter.handleCandidate({
      code,
      hash,
      languageFingerprint,
      displayName: entry.displayName,
      nativeName: entry.nativeName,
      bytes: entry.bytes,
    });
  }

  function startDetection(task) {
    if (!offerCenter || !osdDetector || stopped) return;
    const epoch = detectionEpoch;
    const detection = { cancelled: false, epoch, session: task.session };
    activeDetection = detection;
    diagnostics.detectionsStarted += 1;
    void (async () => {
      let cancelled = false;
      try {
        let blob = task.preparedBlob;
        if (!blob) {
          const prepared = await prepareOcrInput(task.session.img, { maxDim: MAX_OCR_DIM });
          if (
            epoch !== detectionEpoch ||
            detection.cancelled ||
            stopped ||
            task.session.disposed
          ) {
            cancelled = true;
            return;
          }
          blob = prepared.blob;
        }
        if (
          epoch !== detectionEpoch ||
          detection.cancelled ||
          stopped ||
          task.session.disposed
        ) {
          cancelled = true;
          return;
        }
        const data = await osdDetector.detect(blob);
        if (epoch !== detectionEpoch || detection.cancelled || stopped) {
          cancelled = true;
          return;
        }
        diagnostics.detectionsSucceeded += 1;
        const code = mapDetectedScript(data);
        rememberDetection(`${task.hash}|${task.languageFingerprint}`, code ?? null);
        if (!code) return;
        if (
          task.session.disposed ||
          stopped ||
          task.session.result?.source?.hash !== task.hash ||
          (task.sourceUrl && task.session.sourceUrl !== task.sourceUrl)
        ) {
          return;
        }
        submitLanguageCandidate(code, task.hash, task.languageFingerprint);
      } catch (error) {
        if (
          detection.cancelled ||
          epoch !== detectionEpoch ||
          error?.code === "CANCELLED" ||
          stopped
        ) {
          cancelled = true;
          return;
        }
        diagnostics.detectionsFailed += 1;
      } finally {
        if (cancelled) diagnostics.detectionsCancelled += 1;
        if (activeDetection === detection) activeDetection = null;
        if (!stopped && !activeDetection && pendingDetection) {
          const next = pendingDetection;
          pendingDetection = null;
          if (next.epoch === detectionEpoch && offerCenter.shouldDetect?.()) {
            maybeDetectLanguage(next.session, next.result, {
              hash: next.hash,
              languageFingerprint: next.languageFingerprint,
              preparedBlob: next.preparedBlob,
            });
          }
        }
      }
    })();
  }

  function maybeDetectLanguage(session, result, context = {}) {
    if (!offerCenter || !languageSettings || !osdDetector) return;
    if (stopped || session.disposed || !result || !isPoorOcrResult(result)) return;
    if (!offerCenter.shouldDetect?.()) return;
    const hash = typeof context.hash === "string" && context.hash !== ""
      ? context.hash
      : result?.source?.hash;
    const languageFingerprint =
      typeof context.languageFingerprint === "string" && context.languageFingerprint !== ""
        ? context.languageFingerprint
        : languageSet.fingerprint;
    if (typeof hash !== "string" || hash === "") return;
    const cacheKey = `${hash}|${languageFingerprint}`;
    if (detectionCache.has(cacheKey)) {
      diagnostics.detectionCacheHits += 1;
      const cachedCode = detectionCache.get(cacheKey);
      if (cachedCode) submitLanguageCandidate(cachedCode, hash, languageFingerprint);
      return;
    }
    const task = {
      session,
      result,
      hash,
      languageFingerprint,
      preparedBlob: context.preparedBlob ?? null,
      sourceUrl: session.sourceUrl,
      epoch: detectionEpoch,
    };
    if (activeDetection) {
      pendingDetection = task;
      return;
    }
    startDetection(task);
  }

  function reevaluateLanguageOffers() {
    if (!offerCenter || stopped) return;
    for (const session of [...sessions]) {
      if (
        session.disposed ||
        session.status !== "ready" ||
        !session.result ||
        !isVisibleImage(session.img, getStyle)
      ) {
        continue;
      }
      const hash = session.result?.source?.hash;
      if (typeof hash !== "string" || hash === "") continue;
      maybeDetectLanguage(session, session.result, {
        hash,
        languageFingerprint: session.result.languageFingerprint ?? languageSet.fingerprint,
      });
    }
  }

  /**
   * Switch the OCR language/model set. The warm worker is reconfigured only
   * on a real fingerprint change; in-flight work becomes stale, old-language
   * overlays are removed, and visible images are scheduled once under the new
   * set. Cached results for the old set remain isolated under their old keys.
   */
  function applyLanguageSet(next) {
    if (
      !next ||
      (next.fingerprint === languageSet.fingerprint && next.languageString === languageSet.languageString)
    ) {
      return false;
    }
    cancelActiveDetection();
    languageSet = next;
    languageEpoch += 1;
    diagnostics.languageChanges += 1;
    diagnostics.activeLanguages = [...next.codes];
    diagnostics.activeLanguageFingerprint = next.fingerprint;

    let controllerHandled = false;
    if (controller && typeof controller.setLanguageSet === "function") {
      try {
        controllerHandled = controller.setLanguageSet(next) === true;
      } catch {
        controllerHandled = false;
      }
    }
    if (!controllerHandled && controller && typeof controller.cancel === "function") {
      try {
        controller.cancel();
      } catch {
        // The stale-job epoch below still invalidates the in-flight result.
      }
    }
    if (activeJob) {
      activeJob.cancelled = true;
      activeJob = null;
    }
    pending.clear();
    for (const session of [...sessions]) {
      if (session.disposed) continue;
      cancelScheduled(session);
      if (session.retryTimer) {
        clearTimer(session.retryTimer);
        session.retryTimer = 0;
      }
      session.jobSeq += 1;
      removeOverlay(session);
      session.result = null;
      session.status = "idle";
      session.progress = 0;
      session.autoRetries = 0;
      publish(session);
    }
    if (!stopped && languageReady) {
      for (const session of [...sessions]) {
        if (
          !session.disposed &&
          isImageReady(session.img) &&
          isVisibleImage(session.img, getStyle)
        ) {
          scheduleOcr(session);
        }
      }
    }
    return true;
  }

  function handleLanguageSnapshot(snapshot) {
    if (stopped) return;
    const nextOffersEnabled = snapshot?.offerMissingLanguagePacks !== false;
    const offersWereEnabled = offerDetectionEnabled;
    offerDetectionEnabled = nextOffersEnabled;
    if (!nextOffersEnabled) {
      cancelActiveDetection();
      offerCenter?.withdrawForDisabled?.();
    }
    const next = languageSetFromSnapshot(snapshot);
    const wasReady = languageReady;
    languageReady = Boolean(snapshot?.loaded);
    if (
      next.fingerprint !== languageSet.fingerprint ||
      next.languageString !== languageSet.languageString
    ) {
      if (!wasReady) {
        // The first host status supplies the persisted language set before
        // automatic OCR has started. Adopt it as the initial configuration;
        // this is not a runtime language change and must not recreate a worker.
        languageSet = next;
        languageEpoch += 1;
        diagnostics.activeLanguages = [...next.codes];
        diagnostics.activeLanguageFingerprint = next.fingerprint;
        if (controller && typeof controller.setLanguageSet === "function") {
          try {
            controller.setLanguageSet(next);
          } catch {
            // No worker exists before readiness in normal startup.
          }
        }
        if (languageReady && !stopped) {
          for (const session of [...sessions]) {
            if (
              !session.disposed &&
              session.status === "idle" &&
              isImageReady(session.img) &&
              isVisibleImage(session.img, getStyle)
            ) {
              scheduleOcr(session);
            }
          }
        }
        return;
      }
      applyLanguageSet(next);
      if (nextOffersEnabled && !offersWereEnabled) reevaluateLanguageOffers();
      return;
    }
    if (!wasReady && languageReady && !stopped) {
      for (const session of [...sessions]) {
        if (
          !session.disposed &&
          session.status === "idle" &&
          isImageReady(session.img) &&
          isVisibleImage(session.img, getStyle)
        ) {
          scheduleOcr(session);
        }
      }
    }
    if (nextOffersEnabled && !offersWereEnabled) {
      reevaluateLanguageOffers();
    }
  }

  function pumpPending() {
    if (stopped || activeJob) return;
    for (const [session, force] of [...pending]) {
      pending.delete(session);
      if (session.disposed || session.status !== "idle" || !isSessionActive(session)) continue;
      void startOcr(session, { force });
      return;
    }
  }

  function requestOcr(session, request = {}) {
    const force = request.force === true;
    if (stopped || session.disposed || !isImageReady(session.img)) return;
    if (!isVisibleImage(session.img, getStyle)) return;
    if (languageSettings && !languageReady) {
      // Startup OCR waits for the first local status read so a persisted
      // non-default language set is not misread as English+Chinese first.
      void Promise.resolve(languageSettings.ensureLoaded?.()).catch(() => {});
      return;
    }
    if (session.status === "preparing" || session.status === "recognizing") return;
    if (force && session.status !== "idle") {
      session.status = "idle";
      session.progress = 0;
      publish(session);
    }
    if (session.status !== "idle") return;
    if (activeJob) {
      if (activeJob.session === session) return;
      if (isSessionActive(activeJob.session)) {
        pending.set(session, force || pending.get(session) === true);
        return;
      }
      cancelActiveJob(activeJob);
    }
    void startOcr(session, { force });
  }

  function scheduleOcr(session) {
    if (stopped || session.disposed || session.scheduled || session.status !== "idle") return;
    const ticket = { cancelled: false, raf1: 0, raf2: 0, timer: 0 };
    session.scheduled = ticket;
    const run = () => {
      if (session.scheduled === ticket) session.scheduled = null;
      if (ticket.cancelled || stopped || session.disposed || session.status !== "idle") return;
      if (!isImageReady(session.img) || !isVisibleImage(session.img, getStyle)) return;
      requestOcr(session);
    };
    if (typeof raf === "function") {
      ticket.raf1 = raf(() => {
        if (ticket.cancelled) return;
        ticket.raf2 = raf(() => {
          if (ticket.cancelled) return;
          ticket.timer = setTimer(run, 0);
        });
      });
    } else {
      ticket.timer = setTimer(run, 0);
    }
  }

  async function startOcr(session, { force = false } = {}) {
    if (stopped || session.disposed || activeJob) return;
    if (languageSettings && !languageReady) return;
    const img = session.img;
    if (!isImageReady(img) || !isVisibleImage(img, getStyle)) return;
    if (!force && session.status !== "idle") return;
    const id = ++session.jobSeq;
    const jobLanguage = languageSet;
    const jobEpoch = languageEpoch;
    const job = {
      session,
      id,
      cancelled: false,
      languageFingerprint: jobLanguage.fingerprint,
      languageEpoch: jobEpoch,
    };
    activeJob = job;
    diagnostics.jobsStarted += 1;
    session.status = "preparing";
    session.progress = 0;
    publish(session);
    const stale = () =>
      job.cancelled ||
      stopped ||
      session.disposed ||
      activeJob !== job ||
      session.jobSeq !== id ||
      job.languageEpoch !== languageEpoch ||
      job.languageFingerprint !== languageSet.fingerprint;

    try {
      const src = img.currentSrc || img.src;
      if (!src) throw new PreparationError("PREP_FAILED", "The image source is unavailable.");
      if (typeof fetchImpl !== "function") {
        throw new PreparationError("PREP_FAILED", "Image bytes are unavailable.");
      }
      const response = await fetchImpl(src);
      if (stale()) return;
      if (!response || response.ok === false) {
        throw new PreparationError("PREP_FAILED", "Original image bytes are unavailable.");
      }
      const blob = await response.blob();
      if (stale()) return;
      const buffer = await blob.arrayBuffer();
      if (stale()) return;
      const bytes = new Uint8Array(buffer);
      const hash = await hashBytes(bytes);
      if (stale()) return;
      const key = buildCacheKey({
        hash,
        languages: jobLanguage.codes,
        models: jobLanguage.models,
        modelFingerprint: jobLanguage.fingerprint,
      });
      const cached = force ? null : await cache.get(key, hash);
      if (stale()) return;
      if (cached) {
        diagnostics.cacheHits += 1;
        session.autoRetries = 0;
        publishResult(session, cached);
        maybeDetectLanguage(session, cached, {
          hash,
          languageFingerprint: jobLanguage.fingerprint,
        });
        return;
      }

      diagnostics.cacheMisses += 1;
      const prepared = await prepareOcrInput(img, { maxDim: MAX_OCR_DIM });
      if (stale()) return;
      const activeController = getController();
      diagnostics.recognitionsStarted += 1;
      const raw = await activeController.recognize(prepared.blob, {
        onProgress: (message) => {
          if (stale()) return;
          const nextStatus = /recogniz/i.test(String(message?.status || "")) ? "recognizing" : "preparing";
          const percent = clampProgress(Number(message?.progress) * 100);
          if (session.status === nextStatus && session.progress === percent) return;
          session.status = nextStatus;
          session.progress = percent;
          publish(session);
        },
      });
      if (stale()) return;
      const result = normalizeTesseractResult(raw, {
        hash,
        mime: blob.type || "application/octet-stream",
        width: prepared.originalWidth,
        height: prepared.originalHeight,
        ocrWidth: prepared.ocrWidth,
        ocrHeight: prepared.ocrHeight,
        languages: jobLanguage.codes,
        modelFingerprint: jobLanguage.fingerprint,
        engineVersion: OCR_ENGINE_VERSION,
      });
      diagnostics.recognitionsSucceeded += 1;
      void Promise.resolve(cache.put(key, result))
        .then((stored) => {
          if (stored) diagnostics.cacheWrites += 1;
        })
        .catch(() => {});
      session.autoRetries = 0;
      publishResult(session, result);
      maybeDetectLanguage(session, result, {
        hash,
        languageFingerprint: jobLanguage.fingerprint,
        preparedBlob: prepared.blob,
      });
    } catch (error) {
      if (stale() || error?.code === "CANCELLED") return;
      diagnostics.errors += 1;
      session.status = "error";
      session.progress = 0;
      publish(session);
      scheduleRetry(session);
    } finally {
      if (activeJob === job) activeJob = null;
      pumpPending();
    }
  }

  function resetSessionSource(session, sourceUrl) {
    cancelScheduled(session);
    if (session.retryTimer) {
      clearTimer(session.retryTimer);
      session.retryTimer = 0;
    }
    if (activeJob?.session === session) cancelActiveJob(activeJob);
    cancelDetectionForSession(session);
    session.jobSeq += 1;
    removeOverlay(session);
    if (session.rotation !== 0) clearRotationStyles(session);
    session.sourceUrl = sourceUrl;
    session.result = null;
    session.progress = 0;
    session.autoRetries = 0;
    session.status = "idle";
    publish(session);
    if (isImageReady(session.img) && isVisibleImage(session.img, getStyle)) scheduleOcr(session);
  }

  function attachSession(img) {
    if (sessionsByImg.has(img)) return sessionsByImg.get(img);
    const surface = img.closest("[data-document-zoom-surface]");
    const stockFrame = img.closest("[data-image-preview]");
    const viewerSection = img.closest("[data-document-zoom-frame]");
    const scrollport = img.closest("[data-document-zoom-scrollport]");
    if (!surface || !stockFrame || !viewerSection || !scrollport || img.parentElement !== surface) return null;

    const session = {
      img,
      surface,
      stockFrame,
      viewerSection,
      scrollport,
      sourceUrl: img.currentSrc || img.src || "",
      status: "idle",
      progress: 0,
      result: null,
      overlay: null,
      overlayResult: null,
      rotation: 0,
      fallback: false,
      jobSeq: 0,
      autoRetries: 0,
      retryTimer: 0,
      scheduled: null,
      lastLayout: null,
      lastLayoutKey: "",
      disposed: false,
      previousPosition: surface.style.position || "",
      onLoad: null,
      onError: null,
      resizeObserver: null,
      viewportObserver: null,
      surfaceObserver: null,
    };
    session.surface.style.position = "relative";
    session.surface.dataset.dshItsRotation = "0";
    diagnostics.imagesSeen += 1;
    publish(session);
    sessions.add(session);
    sessionsByImg.set(img, session);

    session.onLoad = () => {
      if (session.disposed) return;
      const next = img.currentSrc || img.src || "";
      if (next !== session.sourceUrl) resetSessionSource(session, next);
      else if (session.status === "idle" && isVisibleImage(img, getStyle)) scheduleOcr(session);
    };
    session.onError = () => {
      if (session.disposed) return;
      cancelScheduled(session);
      if (activeJob?.session === session) cancelActiveJob(activeJob);
      removeOverlay(session);
      session.result = null;
      session.status = "idle";
      session.progress = 0;
      publish(session);
    };
    img.addEventListener("load", session.onLoad);
    img.addEventListener("error", session.onError);

    if (typeof ResizeObserverImpl === "function") {
      session.resizeObserver = new ResizeObserverImpl(() => handleLayout(session));
      for (const element of [img, stockFrame, scrollport, viewerSection]) {
        try {
          session.resizeObserver.observe(element);
        } catch {
          // Optional element observation is best effort.
        }
      }
    }
    if (typeof MutationObserverImpl === "function") {
      session.viewportObserver = new MutationObserverImpl(() => handleLayout(session));
      session.viewportObserver.observe(viewerSection, {
        attributes: true,
        attributeFilter: ["style", "data-document-zoom-mode"],
      });
      session.surfaceObserver = new MutationObserverImpl(() => {
        if (
          session.disposed ||
          session.status !== "ready" ||
          !session.overlay ||
          session.overlay.isConnected ||
          !img.isConnected ||
          session.overlayResult !== session.result
        ) {
          return;
        }
        session.surface.appendChild(session.overlay);
        updateOverlayGeometry(session);
      });
      session.surfaceObserver.observe(surface, { childList: true });
    }
    handleLayout(session);
    return session;
  }

  function disposeSession(session) {
    if (!session || session.disposed) return;
    session.disposed = true;
    cancelScheduled(session);
    if (session.retryTimer) clearTimer(session.retryTimer);
    if (activeJob?.session === session) cancelActiveJob(activeJob);
    cancelDetectionForSession(session);
    pending.delete(session);
    session.resizeObserver?.disconnect();
    session.viewportObserver?.disconnect();
    session.surfaceObserver?.disconnect();
    session.resizeObserver = null;
    session.viewportObserver = null;
    session.surfaceObserver = null;
    const img = session.img;
    img?.removeEventListener("load", session.onLoad);
    img?.removeEventListener("error", session.onError);
    removeOverlay(session);
    const surface = session.surface;
    const stillOwnsSurface = surface && surface.isConnected && surface.querySelector("img") === img;
    if (stillOwnsSurface) {
      if (session.rotation !== 0) clearRotationStyles(session);
      for (const prop of ["width", "height", "max-width", "max-height", "position"]) surface.style.removeProperty(prop);
      if (session.previousPosition) surface.style.position = session.previousPosition;
      for (const attr of [
        "data-dsh-its-ocr-status",
        "data-dsh-its-ocr-progress",
        "data-dsh-its-rotation",
      ]) {
        surface.removeAttribute(attr);
      }
    }
    session.viewerSection?.removeAttribute("data-dsh-its-fullscreen");
    session.viewerSection?.removeAttribute("data-dsh-its-fallback-fullscreen");
    sessions.delete(session);
    if (sessionsByImg.get(img) === session) sessionsByImg.delete(img);
  }

  function scan() {
    if (stopped || !doc) return;
    let images;
    try {
      images = [...doc.querySelectorAll(STOCK_IMAGE_SELECTOR)];
    } catch {
      return;
    }
    const live = new Set(images);
    for (const img of images) {
      if (!sessionsByImg.has(img)) attachSession(img);
    }
    for (const [img, session] of [...sessionsByImg]) {
      if (!live.has(img) || !img.isConnected) disposeSession(session);
    }
  }

  function queueScan() {
    if (stopped || scanQueued) return;
    scanQueued = true;
    const run = () => {
      scanQueued = false;
      scan();
    };
    if (typeof queueMicrotask === "function") queueMicrotask(run);
    else setTimer(run, 0);
  }

  function mutationCouldAffectViewer(records) {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (
          node.matches?.(STOCK_IMAGE_SELECTOR) ||
          node.matches?.("[data-image-preview], [data-document-zoom-surface]") ||
          node.querySelector?.(`${STOCK_IMAGE_SELECTOR}, [data-image-preview], [data-document-zoom-surface]`)
        ) {
          return true;
        }
      }
      for (const node of record.removedNodes) {
        if (node.nodeType !== 1) continue;
        if (
          node.matches?.("[data-image-preview], [data-document-zoom-surface]") ||
          node.querySelector?.("[data-image-preview], [data-document-zoom-surface], [data-its-overlay]")
        ) {
          return true;
        }
      }
    }
    return false;
  }

  function onFullscreenChange() {
    syncFullscreen();
  }

  function start() {
    if (started || !doc) return () => {};
    const root = doc.body || doc.documentElement;
    if (!root) return () => {};
    started = true;
    stopped = false;
    if (languageSettings) {
      const initialSnapshot = languageSettings.getSnapshot?.();
      languageSet = languageSetFromSnapshot(initialSnapshot);
      diagnostics.activeLanguages = [...languageSet.codes];
      diagnostics.activeLanguageFingerprint = languageSet.fingerprint;
      languageReady = Boolean(initialSnapshot?.loaded);
      unsubscribeLanguage = languageSettings.subscribe(handleLanguageSnapshot);
      const load = languageSettings.ensureLoaded?.();
      if (load && typeof load.catch === "function") load.catch(() => {});
    }
    try {
      if (win) win[DIAGNOSTICS_GLOBAL] = diagnostics;
    } catch {
      // Diagnostics are optional.
    }
    doc.addEventListener("copy", onCopy, true);
    doc.addEventListener("keydown", onKeyDown, false);
    doc.addEventListener("fullscreenchange", onFullscreenChange, false);
    if (typeof MutationObserverImpl === "function") {
      observer = new MutationObserverImpl((records) => {
        if (mutationCouldAffectViewer(records)) queueScan();
      });
      observer.observe(root, { childList: true, subtree: true });
    }
    scan();
    return stop;
  }

  function stop() {
    if (!started) return;
    started = false;
    stopped = true;
    observer?.disconnect();
    observer = null;
    scanQueued = false;
    doc.removeEventListener("copy", onCopy, true);
    doc.removeEventListener("keydown", onKeyDown, false);
    doc.removeEventListener("fullscreenchange", onFullscreenChange, false);
    for (const session of [...sessions]) disposeSession(session);
    pending.clear();
    if (activeJob) cancelActiveJob(activeJob);
    cancelActiveDetection();
    try {
      osdDetector?.dispose?.();
    } catch {
      // Best-effort OSD worker release while unloading.
    }
    unsubscribeLanguage?.();
    unsubscribeLanguage = null;
    if (controller && typeof controller.dispose === "function") {
      try {
        controller.dispose();
      } catch {
        // Best-effort worker release while the plugin is unloading.
      }
    }
    controller = null;
    try {
      if (win && win[DIAGNOSTICS_GLOBAL] === diagnostics) delete win[DIAGNOSTICS_GLOBAL];
    } catch {
      // Diagnostics are optional.
    }
  }

  return { start, stop, scan, diagnostics };
}
