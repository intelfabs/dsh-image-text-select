/**
 * Browser store for host-persisted OCR language settings.
 *
 * It talks only to the plugin's fixed, same-origin authenticated API. Status
 * reads are local and may happen on startup; the host performs an upstream
 * model download only when download(code) posts an explicit user action.
 */
import {
  DEFAULT_AUTO_DOWNLOAD_DETECTED,
  DEFAULT_ACTIVATE_AFTER_DOWNLOAD,
  DEFAULT_ACTIVE_LANGUAGES,
  DEFAULT_OFFER_MISSING_LANGUAGE_PACKS,
  LANGUAGE_API_ROUTE,
  LANGUAGE_CATALOG,
  computeLanguageSet,
  resolveLanguageApiBase,
} from "../host/catalog.js";

export class LanguageSettingsError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "LanguageSettingsError";
    this.code = code;
    this.status = status;
  }
}

function catalogPresentation(catalog) {
  return catalog.map((entry) => ({
    code: entry.code,
    displayName: entry.displayName,
    nativeName: entry.nativeName,
    bundled: entry.bundled,
    installed: entry.bundled,
    state: entry.bundled ? "bundled" : "not-installed",
    bytes: entry.bytes,
    sha256: entry.sha256,
    modelVersion: entry.modelVersion,
    sourcePackage: entry.sourcePackage,
    sourcePackageVersion: entry.sourcePackageVersion,
    license: entry.license,
  }));
}

/** Local fallback snapshot: bundled languages work before any host response. */
export function defaultLanguageSnapshot(catalog = LANGUAGE_CATALOG) {
  const entries = catalogPresentation(catalog);
  const active = catalog.filter((entry) => DEFAULT_ACTIVE_LANGUAGES.includes(entry.code)).map((entry) => entry.code);
  return {
    schemaVersion: 1,
    loaded: false,
    loading: false,
    loadError: null,
    catalog: entries,
    active,
    activateAfterDownload: DEFAULT_ACTIVATE_AFTER_DOWNLOAD,
    offerMissingLanguagePacks: DEFAULT_OFFER_MISSING_LANGUAGE_PACKS,
    autoDownloadDetected: DEFAULT_AUTO_DOWNLOAD_DETECTED,
    declinedLanguageOffers: [],
    languageSet: computeLanguageSet(catalog, active),
    jobs: {},
    revision: 0,
  };
}

function clampNumber(value, fallback = 0) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(100, Math.max(0, number));
}

function sanitizeJob(raw, code, totalBytes) {
  const phases = new Set(["downloading", "verifying", "cancelling", "error"]);
  const phase = phases.has(raw?.phase) ? raw.phase : "downloading";
  const receivedBytes = Math.max(0, Math.min(totalBytes, Number.isFinite(Number(raw?.receivedBytes)) ? Number(raw.receivedBytes) : 0));
  const error = raw?.error && typeof raw.error === "object" && typeof raw.error.code === "string"
    ? {
        code: raw.error.code,
        message: typeof raw.error.message === "string" ? raw.error.message : "",
      }
    : null;
  return {
    code,
    phase,
    receivedBytes,
    totalBytes,
    percent: phase === "verifying" ? 100 : Math.round(clampNumber(raw?.percent, 0)),
    error,
  };
}

/**
 * Normalize a host status response against the built-in catalog. Unknown
 * language codes, jobs, and arbitrary fields from a response are ignored.
 */
export function normalizeLanguageStatus(raw, catalog = LANGUAGE_CATALOG) {
  if (!raw || typeof raw !== "object" || raw.schemaVersion !== 1 || !Array.isArray(raw.catalog)) {
    throw new LanguageSettingsError("INVALID_STATUS", "The language service returned an invalid response.");
  }
  const serverEntries = new Map();
  for (const item of raw.catalog) {
    if (item && typeof item === "object" && typeof item.code === "string") serverEntries.set(item.code, item);
  }
  const builtIn = validateClientCatalog(catalog);
  const entries = builtIn.map((entry) => {
    const server = serverEntries.get(entry.code);
    const installed = entry.bundled || (server?.installed === true && server?.state === "installed");
    return {
      code: entry.code,
      displayName: entry.displayName,
      nativeName: entry.nativeName,
      bundled: entry.bundled,
      installed,
      state: entry.bundled ? "bundled" : installed ? "installed" : "not-installed",
      bytes: entry.bytes,
      sha256: entry.sha256,
      modelVersion: entry.modelVersion,
      sourcePackage: entry.sourcePackage,
      sourcePackageVersion: entry.sourcePackageVersion,
      license: entry.license,
    };
  });
  const rawActive = Array.isArray(raw.active) ? raw.active : [];
  let active = builtIn
    .filter((entry) => rawActive.includes(entry.code) && entries.find((item) => item.code === entry.code)?.installed)
    .map((entry) => entry.code);
  if (active.length === 0) {
    active = builtIn.filter((entry) => DEFAULT_ACTIVE_LANGUAGES.includes(entry.code)).map((entry) => entry.code);
  }
  const jobs = {};
  for (const entry of builtIn) {
    const rawJob = raw.jobs && typeof raw.jobs === "object" ? raw.jobs[entry.code] : null;
    if (rawJob && typeof rawJob === "object") {
      jobs[entry.code] = sanitizeJob(rawJob, entry.code, entry.bytes);
    }
  }
  const rawDeclined = Array.isArray(raw.declinedLanguageOffers) ? raw.declinedLanguageOffers : [];
  const declinedSet = new Set(rawDeclined.filter((code) => typeof code === "string"));
  const declinedLanguageOffers = builtIn
    .filter((entry) => !entry.bundled && declinedSet.has(entry.code))
    .map((entry) => entry.code);
  return {
    schemaVersion: 1,
    catalog: entries,
    active,
    activateAfterDownload: raw.activateAfterDownload !== false,
    offerMissingLanguagePacks: raw.offerMissingLanguagePacks !== false,
    autoDownloadDetected: raw.autoDownloadDetected === true,
    declinedLanguageOffers,
    languageSet: computeLanguageSet(builtIn, active),
    jobs,
  };
}

function validateClientCatalog(catalog) {
  return Array.isArray(catalog) ? catalog : LANGUAGE_CATALOG;
}

function hasActiveJobs(snapshot) {
  return Object.values(snapshot.jobs ?? {}).some((job) =>
    job && (job.phase === "downloading" || job.phase === "verifying" || job.phase === "cancelling"));
}

function snapshotSignature(snapshot) {
  return JSON.stringify({
    loaded: snapshot.loaded,
    loading: snapshot.loading,
    loadError: snapshot.loadError,
    catalog: snapshot.catalog.map((entry) => [entry.code, entry.installed, entry.state]),
    active: snapshot.active,
    activateAfterDownload: snapshot.activateAfterDownload,
    offerMissingLanguagePacks: snapshot.offerMissingLanguagePacks,
    autoDownloadDetected: snapshot.autoDownloadDetected,
    declinedLanguageOffers: snapshot.declinedLanguageOffers,
    jobs: Object.values(snapshot.jobs)
      .map((job) => [job.code, job.phase, job.receivedBytes, job.totalBytes, job.percent, job.error?.code ?? ""]),
  });
}

function describeError(error) {
  if (error instanceof LanguageSettingsError) {
    return { code: error.code, message: error.message };
  }
  return {
    code: "HOST_UNREACHABLE",
    message: "The plugin's language service could not be reached.",
  };
}

export function createLanguageApi(apiBase, fetchImpl = globalThis.fetch) {
  const base = typeof apiBase === "string" && apiBase.endsWith("/") ? apiBase : `${apiBase}/`;
  async function request(action, init) {
    if (typeof fetchImpl !== "function") {
      throw new LanguageSettingsError("HOST_UNREACHABLE", "The language service is unavailable.");
    }
    let response;
    try {
      response = await fetchImpl(new URL(action, base).href, {
        ...init,
        cache: "no-store",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          ...(init?.headers ?? {}),
        },
      });
    } catch (error) {
      throw new LanguageSettingsError(
        "HOST_UNREACHABLE",
        "The plugin's language service could not be reached.",
        Number(error?.status) || 0,
      );
    }
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const code = typeof payload?.error?.code === "string" ? payload.error.code : `HTTP_${response.status}`;
      const message = typeof payload?.error?.message === "string"
        ? payload.error.message
        : "The language service request failed.";
      throw new LanguageSettingsError(code, message, response.status);
    }
    return payload;
  }
  return {
    getStatus: () => request("status", { method: "GET" }),
    post: (action, body) =>
      request(action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
  };
}

export class LanguageSettingsStore {
  constructor(options = {}) {
    this.catalog = options.catalog ?? LANGUAGE_CATALOG;
    this.pollIntervalMs = Number.isFinite(options.pollIntervalMs) ? Math.max(10, options.pollIntervalMs) : 250;
    this.setTimer = options.setTimeout ?? globalThis.setTimeout?.bind(globalThis);
    this.clearTimer = options.clearTimeout ?? globalThis.clearTimeout?.bind(globalThis);
    this.api = options.api ?? createLanguageApi(
      options.apiBase ?? resolveLanguageApiBase(),
      options.fetch ?? globalThis.fetch?.bind(globalThis),
    );
    this.snapshot = defaultLanguageSnapshot(this.catalog);
    this.listeners = new Set();
    this.pollTimer = 0;
    this.loadingPromise = null;
    this.refreshPromise = null;
    this.disposed = false;
    this.getSnapshot = this.getSnapshot.bind(this);
    this.subscribe = this.subscribe.bind(this);
  }

  getSnapshot() {
    return this.snapshot;
  }

  subscribe(listener) {
    if (typeof listener !== "function") return () => {};
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  replace(next) {
    if (this.disposed) return;
    const candidate = { ...this.snapshot, ...next };
    if (snapshotSignature(candidate) === snapshotSignature(this.snapshot)) return;
    candidate.revision = (this.snapshot.revision ?? 0) + 1;
    this.snapshot = candidate;
    for (const listener of [...this.listeners]) {
      try {
        listener(this.snapshot);
      } catch {
        // One UI listener must not stop other listeners or OCR updates.
      }
    }
  }

  applyServerStatus(raw) {
    const status = normalizeLanguageStatus(raw, this.catalog);
    this.replace({
      ...status,
      loaded: true,
      loading: false,
      loadError: null,
    });
    this.schedulePoll();
    return this.snapshot;
  }

  schedulePoll() {
    if (this.disposed || this.pollTimer || !hasActiveJobs(this.snapshot)) return;
    this.pollTimer = this.setTimer(() => {
      this.pollTimer = 0;
      if (this.disposed) return;
      void this.refresh();
    }, this.pollIntervalMs);
  }

  async fetchAndApply() {
    try {
      const raw = await this.api.getStatus();
      return this.applyServerStatus(raw);
    } catch (error) {
      this.replace({
        loaded: true,
        loading: false,
        loadError: describeError(error),
      });
      if (hasActiveJobs(this.snapshot)) this.schedulePoll();
      return this.snapshot;
    }
  }

  refresh() {
    if (this.disposed) return Promise.resolve(this.snapshot);
    if (this.refreshPromise) return this.refreshPromise;
    const promise = this.fetchAndApply().finally(() => {
      if (this.refreshPromise === promise) this.refreshPromise = null;
    });
    this.refreshPromise = promise;
    return promise;
  }

  ensureLoaded() {
    if (this.disposed) return Promise.resolve(this.snapshot);
    if (this.snapshot.loaded) return Promise.resolve(this.snapshot);
    if (this.loadingPromise) return this.loadingPromise;
    this.replace({ loading: true });
    const promise = this.refresh().finally(() => {
      if (this.loadingPromise === promise) this.loadingPromise = null;
    });
    this.loadingPromise = promise;
    return promise;
  }

  async postAction(action, body) {
    if (this.disposed) throw new LanguageSettingsError("DISPOSED", "The language settings are no longer available.");
    await this.ensureLoaded();
    const raw = await this.api.post(action, body);
    return this.applyServerStatus(raw);
  }

  async download(code) {
    return this.postAction("download", { code });
  }

  async cancel(code) {
    return this.postAction("cancel", { code });
  }

  async remove(code) {
    return this.postAction("remove", { code });
  }

  async setActive(languages) {
    return this.postAction("active", { languages });
  }

  async setPreferences(preferences) {
    if (!preferences || typeof preferences !== "object" || Array.isArray(preferences)) {
      throw new LanguageSettingsError("INVALID_SETTING", "Language-pack preferences must be an object.");
    }
    const allowed = ["activateAfterDownload", "offerMissingLanguagePacks", "autoDownloadDetected"];
    const normalized = {};
    for (const key of allowed) {
      if (!Object.prototype.hasOwnProperty.call(preferences, key)) continue;
      if (typeof preferences[key] !== "boolean") {
        throw new LanguageSettingsError("INVALID_SETTING", "Language-pack preferences must be true or false.");
      }
      normalized[key] = preferences[key];
    }
    if (Object.keys(normalized).length === 0) {
      throw new LanguageSettingsError("INVALID_SETTING", "Choose at least one language-pack preference.");
    }
    return this.postAction("preferences", normalized);
  }

  async setActivateAfterDownload(enabled) {
    if (typeof enabled !== "boolean") {
      throw new LanguageSettingsError("INVALID_SETTING", "The automatic activation setting must be true or false.");
    }
    return this.setPreferences({ activateAfterDownload: enabled });
  }

  async setOfferMissingLanguagePacks(enabled) {
    if (typeof enabled !== "boolean") {
      throw new LanguageSettingsError("INVALID_SETTING", "The missing-language offer setting must be true or false.");
    }
    return this.setPreferences({ offerMissingLanguagePacks: enabled });
  }

  async setAutoDownloadDetected(enabled) {
    if (typeof enabled !== "boolean") {
      throw new LanguageSettingsError("INVALID_SETTING", "The automatic download setting must be true or false.");
    }
    return this.setPreferences({ autoDownloadDetected: enabled });
  }

  validateOfferLanguage(code) {
    if (typeof code !== "string" || code === "") {
      throw new LanguageSettingsError("UNKNOWN_LANGUAGE", "That language is not in the supported catalog.");
    }
    const entry = Array.isArray(this.catalog) ? this.catalog.find((item) => item.code === code) : null;
    if (!entry) {
      throw new LanguageSettingsError("UNKNOWN_LANGUAGE", "That language is not in the supported catalog.");
    }
    if (entry.bundled) {
      throw new LanguageSettingsError("BUNDLED_LANGUAGE", "Bundled offline languages cannot be offered.");
    }
    return entry;
  }

  /** One-shot explicit offer acceptance: the host activates this code on success. */
  async acceptOffer(code) {
    this.validateOfferLanguage(code);
    return this.postAction("download", { code, intent: "offer" });
  }

  /** Silent automatic download, gated again by host preferences and decline state. */
  async autoDownload(code) {
    this.validateOfferLanguage(code);
    return this.postAction("download", { code, intent: "auto" });
  }

  /** Permanently decline offers for one downloadable catalog language. */
  async declineOffer(code) {
    this.validateOfferLanguage(code);
    return this.postAction("decline", { code });
  }

  async declineLanguageOffer(code) {
    return this.declineOffer(code);
  }

  dispose() {
    this.disposed = true;
    if (this.pollTimer) {
      this.clearTimer?.(this.pollTimer);
      this.pollTimer = 0;
    }
    this.listeners.clear();
  }
}
