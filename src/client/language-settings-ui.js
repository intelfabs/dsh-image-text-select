/**
 * Plugin-owned OCR language settings section.
 *
 * This renders only inside Settings.section / the plugin's Plugins-page
 * detail. It never portals into or decorates the stock image viewer.
 */
import * as React from "react";
import { installManagementStyle } from "./management-styles.js";

import { LANGUAGE_UI_DICTIONARIES } from "./language-ui-copy.js";

const ERROR_KEYS = {
  DOWNLOAD_FAILED: "errNetwork",
  DOWNLOAD_TIMEOUT: "errTimeout",
  HTTP_ERROR: "errHttp",
  CHECKSUM_MISMATCH: "errChecksum",
  SIZE_MISMATCH: "errSize",
  UNEXPECTED_CONTENT: "errContent",
  STORAGE_ERROR: "errStorage",
  HOST_UNREACHABLE: "errHost",
  NOT_INSTALLED: "errNotInstalled",
  UNKNOWN_LANGUAGE: "errUnknown",
  BUNDLED_LANGUAGE: "errBundled",
  DOWNLOAD_IN_PROGRESS: "errBusy",
  INVALID_LANGUAGE_SET: "errInvalid",
  INVALID_REQUEST: "errInvalid",
  INVALID_SETTING: "errInvalid",
};

function errorText(error, t) {
  const key = ERROR_KEYS[error?.code];
  if (key) return t(key);
  return error?.message || t("actionFailed");
}

function formatMegabytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "?";
  return (value / (1024 * 1024)).toFixed(1);
}

function jobStatus(job, t) {
  if (job.phase === "verifying") return { label: t("verifying"), tone: "" };
  if (job.phase === "cancelling") return { label: t("cancelling"), tone: "" };
  if (job.phase === "error") return { label: t("downloadFailed"), tone: "error" };
  return { label: t("downloading", { percent: Math.round(job.percent) }), tone: "" };
}

export function LanguageSettingsPanel({ store, t: suppliedT }) {
  const t = typeof suppliedT === "function" ? suppliedT : (key, params) => {
    let text = LANGUAGE_UI_DICTIONARIES.en[key] ?? key;
    if (params) {
      for (const [name, value] of Object.entries(params)) text = text.replaceAll(`{${name}}`, String(value));
    }
    return text;
  };
  const snapshot = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [pending, setPending] = React.useState(() => new Set());
  const [actionError, setActionError] = React.useState(null);

  React.useEffect(() => {
    installManagementStyle();
    void store.ensureLoaded();
  }, [store]);

  async function runAction(key, operation) {
    setPending((previous) => new Set(previous).add(key));
    setActionError(null);
    try {
      await operation();
    } catch (error) {
      setActionError({ code: error?.code, message: error?.message });
    } finally {
      setPending((previous) => {
        const next = new Set(previous);
        next.delete(key);
        return next;
      });
    }
  }

  const activeSet = new Set(snapshot.active);
  const onlyOneActive = snapshot.active.length <= 1;

  function setOneActive(code, enabled) {
    const next = snapshot.catalog
      .filter((entry) => (entry.code === code ? enabled : activeSet.has(entry.code)))
      .map((entry) => entry.code);
    return runAction(`active:${code}`, () => store.setActive(next));
  }

  return (
    <section
      className="dsh-its-lang-root"
      aria-labelledby="dsh-its-language-heading"
      data-dsh-its-language-manager="true"
      data-language-loaded={snapshot.loaded ? "true" : "false"}
    >
      <h2 className="dsh-its-lang-title" id="dsh-its-language-heading">{t("title")}</h2>
      <p className="dsh-its-lang-intro">{t("intro")}</p>
      <p className="dsh-its-lang-privacy">{t("privacy")}</p>
      {snapshot.loading && !snapshot.loaded ? (
        <p className="dsh-its-lang-statusline" role="status">{t("loading")}</p>
      ) : null}
      {snapshot.loadError ? (
        <div className="dsh-its-lang-error" role="alert">
          <span>{t("loadError")} </span>
          <button
            type="button"
            className="dsh-its-lang-btn"
            disabled={pending.has("refresh")}
            onClick={() => void runAction("refresh", () => store.refresh())}
          >
            {t("retryConnection")}
          </button>
        </div>
      ) : null}
      {actionError ? (
        <div className="dsh-its-lang-error" role="alert">{errorText(actionError, t)}</div>
      ) : null}

      <div className="dsh-its-lang-section">
        <h3 className="dsh-its-lang-section-title">{t("activeTitle")}</h3>
        <p className="dsh-its-lang-hint">{t("activeHint")}</p>
        <div className="dsh-its-lang-list">
          {snapshot.catalog.filter((entry) => entry.installed).map((entry) => {
            const checked = activeSet.has(entry.code);
            const busy = pending.has(`active:${entry.code}`);
            const locked = checked && onlyOneActive;
            return (
              <div className="dsh-its-lang-row" key={`active-${entry.code}`} data-active-language={entry.code}>
                <div className="dsh-its-lang-row-main">
                  <label className="dsh-its-lang-name" htmlFor={`dsh-its-active-${entry.code}`}>
                    <input
                      id={`dsh-its-active-${entry.code}`}
                      className="dsh-its-lang-check"
                      type="checkbox"
                      checked={checked}
                      disabled={busy || locked}
                      title={locked ? t("lastActive") : undefined}
                      aria-label={t("useLanguage", { language: entry.displayName })}
                      onChange={(event) => void setOneActive(entry.code, event.target.checked)}
                    />
                    <span>{entry.displayName}</span>
                    <span className="dsh-its-lang-native">{entry.nativeName}</span>
                    {checked ? <span className="dsh-its-lang-active-mark">{t("activeMark")}</span> : null}
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="dsh-its-lang-section">
        <h3 className="dsh-its-lang-section-title">{t("offerBehaviorTitle")}</h3>
        <label className="dsh-its-lang-toggle" htmlFor="dsh-its-offer-missing-packs">
          <input
            id="dsh-its-offer-missing-packs"
            className="dsh-its-lang-check"
            type="checkbox"
            checked={snapshot.offerMissingLanguagePacks}
            disabled={pending.has("preference:offerMissingLanguagePacks")}
            aria-describedby="dsh-its-offer-missing-packs-hint"
            data-its-offer-missing-packs="true"
            onChange={(event) =>
              void runAction("preference:offerMissingLanguagePacks", () =>
                store.setOfferMissingLanguagePacks(event.target.checked),
              )
            }
          />
          <span>{t("offerMissingLanguagePacks")}</span>
        </label>
        <p className="dsh-its-lang-hint dsh-its-lang-toggle-hint" id="dsh-its-offer-missing-packs-hint">
          {t("offerMissingLanguagePacksHint")}
        </p>
        <label className="dsh-its-lang-toggle" htmlFor="dsh-its-auto-download-detected">
          <input
            id="dsh-its-auto-download-detected"
            className="dsh-its-lang-check"
            type="checkbox"
            checked={snapshot.autoDownloadDetected}
            disabled={!snapshot.offerMissingLanguagePacks || pending.has("preference:autoDownloadDetected")}
            aria-describedby="dsh-its-auto-download-detected-hint"
            data-its-auto-download-detected="true"
            onChange={(event) =>
              void runAction("preference:autoDownloadDetected", () =>
                store.setAutoDownloadDetected(event.target.checked),
              )
            }
          />
          <span>{t("autoDownloadDetected")}</span>
        </label>
        <p className="dsh-its-lang-hint dsh-its-lang-toggle-hint" id="dsh-its-auto-download-detected-hint">
          {t("autoDownloadDetectedHint")}
        </p>
      </div>

      <div className="dsh-its-lang-section">
        <h3 className="dsh-its-lang-section-title">{t("downloadBehaviorTitle")}</h3>
        <label className="dsh-its-lang-toggle" htmlFor="dsh-its-activate-after-download">
          <input
            id="dsh-its-activate-after-download"
            className="dsh-its-lang-check"
            type="checkbox"
            checked={snapshot.activateAfterDownload}
            disabled={pending.has("preference:activateAfterDownload")}
            aria-describedby="dsh-its-activate-after-download-hint"
            data-its-activate-after-download="true"
            onChange={(event) =>
              void runAction("preference:activateAfterDownload", () =>
                store.setActivateAfterDownload(event.target.checked),
              )
            }
          />
          <span>{t("activateAfterDownload")}</span>
        </label>
        <p className="dsh-its-lang-hint dsh-its-lang-toggle-hint" id="dsh-its-activate-after-download-hint">
          {t("activateAfterDownloadHint")}
        </p>
      </div>

      <div className="dsh-its-lang-section">
        <h3 className="dsh-its-lang-section-title">{t("packsTitle")}</h3>
        <div className="dsh-its-lang-list">
          {snapshot.catalog.map((entry) => {
            const job = snapshot.jobs?.[entry.code] ?? null;
            const activeJob = job && job.phase !== "error";
            const failed = job && job.phase === "error";
            const busyKey = `download:${entry.code}`;
            const actionPending = pending.has(busyKey);
            const stateName = entry.bundled
              ? "bundled"
              : entry.installed
                ? "installed"
                : failed
                  ? "error"
                  : activeJob
                    ? job.phase
                    : "not-installed";
            const status = job && !entry.installed
              ? jobStatus(job, t)
              : {
                  label: entry.bundled ? t("bundled") : entry.installed ? t("installed") : t("notInstalled"),
                  tone: entry.installed ? "ready" : "",
                };
            return (
              <div
                className="dsh-its-lang-row"
                key={entry.code}
                data-language-code={entry.code}
                data-language-state={stateName}
              >
                <div className="dsh-its-lang-row-main">
                  <div className="dsh-its-lang-row-info">
                    <div className="dsh-its-lang-name">
                      <span>{entry.displayName}</span>
                      <span className="dsh-its-lang-native">{entry.nativeName}</span>
                      {activeSet.has(entry.code) ? (
                        <span className="dsh-its-lang-active-mark">{t("activeMark")}</span>
                      ) : null}
                    </div>
                    <p className="dsh-its-lang-meta">
                      {t("meta", {
                        size: formatMegabytes(entry.bytes),
                        model: entry.modelVersion,
                        source: entry.sourcePackage,
                        version: entry.sourcePackageVersion,
                        license: entry.license,
                      })}
                    </p>
                    <div className="dsh-its-lang-state" data-tone={status.tone}>{status.label}</div>
                    {failed && job.error ? (
                      <div className="dsh-its-lang-error-row" role="alert">{errorText(job.error, t)}</div>
                    ) : null}
                  </div>
                  <div className="dsh-its-lang-actions">
                    {!entry.bundled && !entry.installed && !activeJob ? (
                      <button
                        type="button"
                        className="dsh-its-lang-btn dsh-its-lang-btn-primary"
                        disabled={actionPending}
                        onClick={() =>
                          void runAction(busyKey, async () => {
                            await store.download(entry.code);
                          })
                        }
                      >
                        {failed ? t("retry") : t("download")}
                      </button>
                    ) : null}
                    {!entry.bundled && !entry.installed && activeJob ? (
                      <button
                        type="button"
                        className="dsh-its-lang-btn"
                        disabled={job.phase === "cancelling" || actionPending}
                        onClick={() =>
                          void runAction(busyKey, async () => {
                            await store.cancel(entry.code);
                          })
                        }
                      >
                        {t("cancel")}
                      </button>
                    ) : null}
                    {!entry.bundled && entry.installed ? (
                      <button
                        type="button"
                        className="dsh-its-lang-btn dsh-its-lang-btn-danger"
                        disabled={pending.has(`remove:${entry.code}`)}
                        onClick={() =>
                          void runAction(`remove:${entry.code}`, async () => {
                            await store.remove(entry.code);
                          })
                        }
                      >
                        {t("remove")}
                      </button>
                    ) : null}
                  </div>
                </div>
                {activeJob && !entry.installed ? (
                  <div className="dsh-its-lang-progress-row">
                    <div
                      className="dsh-its-lang-progress"
                      role="progressbar"
                      aria-label={t("downloading", { percent: Math.round(job.percent) })}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(job.percent)}
                    >
                      <div
                        className="dsh-its-lang-progress-fill"
                        style={{ width: `${Math.max(0, Math.min(100, Number(job.percent) || 0))}%` }}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
