/** Compact, touch-friendly OCR controls and live status region. */
import React from "react";
import { fillTemplate, clampProgress } from "./geometry.js";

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

function SelectIcon() {
  return icon(
    <>
      <path d="M8 4h8M8 20h8M12 4v16" />
    </>,
  );
}

function CopyIcon() {
  return icon(
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4V4h11v1" />
    </>,
  );
}

function RetryIcon() {
  return icon(
    <>
      <path d="M4.5 9.5A8 8 0 1 1 4 14M4 4v6h6" />
    </>,
  );
}

export function statusMessage(props) {
  const { t, status, progress, result, errorCode, debug } = props;
  const percent = clampProgress(progress);
  switch (status) {
    case "preparing":
      return fillTemplate(t("statusPreparing"), { percent });
    case "recognizing":
      return fillTemplate(t("statusRecognizing"), { percent });
    case "ready": {
      if (debug) {
        return fillTemplate(t("statusReadyDebug"), {
          tokens: result?.tokens?.length ?? 0,
          confidence: Math.round(Number(result?.confidence ?? 0)),
        });
      }
      return t("statusReady");
    }
    case "empty":
      return t("statusEmpty");
    case "error": {
      const keys = {
        TIMEOUT: "errorTimeout",
        ASSET: "errorAsset",
        WORKER: "errorWorker",
        TOO_LARGE: "errorLarge",
        PREP_FAILED: "errorPrepare",
      };
      return t(keys[errorCode] ?? "errorGeneric");
    }
    case "cancelled":
      return t("statusCancelled");
    default:
      return t("statusIdle");
  }
}

export function OcrToolbar(props) {
  const {
    t,
    status,
    mode,
    progress,
    result,
    errorCode,
    copyState,
    onSelect,
    onCopyAll,
    onRetry,
    debug = false,
    imageReady = true,
  } = props;
  const busy = status === "preparing" || status === "recognizing";
  const selecting = mode === "select" && status === "ready";
  const hasText = status === "ready" && typeof result?.text === "string" && result.text.trim() !== "";
  const selectDisabled = !imageReady || busy || status === "empty" || status === "error";
  const message = statusMessage({ t, status, progress, result, errorCode, debug });
  const copyLabel = copyState === "copied" ? t("copied") : copyState === "failed" ? t("copyFailed") : t("copyAll");
  const selectLabel = selecting ? t("doneSelecting") : t("selectText");

  return (
    <div
      className="dsh-its-ocrbar"
      data-preview-image-control="true"
      data-its-ocrbar="true"
      role="toolbar"
      aria-label={t("ocrControls")}
    >
      <div className="dsh-its-ocr-actions">
        <button
          type="button"
          className="dsh-its-btn dsh-its-primary"
          data-its-action="select-text"
          data-active={selecting ? "true" : "false"}
          aria-pressed={selecting}
          aria-label={selectLabel}
          title={selectLabel}
          disabled={selectDisabled}
          onClick={onSelect}
        >
          <SelectIcon />
          <span>{selectLabel}</span>
        </button>
        <button
          type="button"
          className="dsh-its-btn dsh-its-secondary"
          data-its-action="copy-all"
          data-copy-state={copyState}
          aria-label={copyLabel}
          title={copyLabel}
          disabled={!hasText}
          onClick={onCopyAll}
        >
          <CopyIcon />
          <span>{copyLabel}</span>
        </button>
        {status === "error" ? (
          <button
            type="button"
            className="dsh-its-btn dsh-its-secondary"
            data-its-action="retry"
            aria-label={t("retry")}
            title={t("retry")}
            onClick={onRetry}
          >
            <RetryIcon />
            <span>{t("retry")}</span>
          </button>
        ) : null}
      </div>
      <span
        className="dsh-its-status"
        data-its-status={status}
        data-its-error={status === "error" ? "true" : "false"}
        role={status === "error" ? "alert" : "status"}
        aria-live={status === "error" ? "assertive" : "polite"}
        title={message}
      >
        {message}
      </span>
    </div>
  );
}
