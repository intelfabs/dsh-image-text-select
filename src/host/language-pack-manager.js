/**
 * Host-side manager for opt-in Tesseract language packs.
 *
 * Security / durability invariants:
 * - Only pinned built-in catalog entries are accepted; requests carry codes.
 * - Network I/O happens only from startDownload(), after a manual click, an
 *   explicit offer acceptance, or an explicitly enabled silent-auto request.
 * - Downloads are HTTPS-only, size-capped, SHA-256 verified, written to a
 *   temporary directory, and atomically renamed into a content-addressed path.
 * - Packs and settings live under the DSH cache directory, never under
 *   node_modules or inside app.asar, so plugin/app updates do not remove them.
 * - State writes are serialized and atomic. Missing/corrupt files, stale model
 *   versions, bad JSON, cancellation, and failed downloads fall back safely.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_AUTO_DOWNLOAD_DETECTED,
  DEFAULT_ACTIVATE_AFTER_DOWNLOAD,
  DEFAULT_ACTIVE_LANGUAGES,
  DEFAULT_OFFER_MISSING_LANGUAGE_PACKS,
  DOWNLOAD_INTENTS,
  LANGUAGE_CATALOG,
  LANGUAGE_CATALOG_VERSION,
  MAX_LANGUAGE_PACK_BYTES,
  computeLanguageSet,
  languageFileName,
  validateLanguageCatalog,
} from "./catalog.js";

export const LANGUAGE_STATE_SCHEMA_VERSION = 1;
export const DEFAULT_LANGUAGE_DOWNLOAD_TIMEOUT_MS = 120_000;
const ALLOWED_CONTENT_TYPES = new Set([
  "application/gzip",
  "application/x-gzip",
  "application/octet-stream",
]);
const JSON_BODY_LIMIT = 16 * 1024;

export class LanguagePackError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = "LanguagePackError";
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

function isUnsafePathSegment(segment) {
  const lower = String(segment).toLowerCase();
  return lower === "node_modules" || lower === "app.asar";
}

/** Refuse cache locations inside dependencies or the packaged application. */
export function assertSafeLanguageCacheDir(cacheDir) {
  const resolved = path.resolve(String(cacheDir ?? ""));
  const segments = resolved.split(/[\\/]+/).filter(Boolean);
  if (!path.isAbsolute(resolved) || segments.some(isUnsafePathSegment)) {
    throw new LanguagePackError(
      "UNSAFE_CACHE_DIR",
      "Language packs must be stored outside node_modules and app.asar.",
    );
  }
  return resolved;
}

/** Resolve the durable, plugin-owned OCR language cache under the DSH home. */
export function resolveLanguageCacheDir(options = {}) {
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? os.homedir();
  const configured = typeof env.DSH_HOME === "string" && env.DSH_HOME.trim() !== ""
    ? env.DSH_HOME.trim()
    : path.join(homeDir, ".dsh");
  return assertSafeLanguageCacheDir(path.resolve(configured, "cache", "dsh-image-text-select", "language-packs"));
}

function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function defaultState(catalog) {
  return {
    schemaVersion: LANGUAGE_STATE_SCHEMA_VERSION,
    installed: {},
    active: catalog.filter((entry) => DEFAULT_ACTIVE_LANGUAGES.includes(entry.code)).map((entry) => entry.code),
    activateAfterDownload: DEFAULT_ACTIVATE_AFTER_DOWNLOAD,
    offerMissingLanguagePacks: DEFAULT_OFFER_MISSING_LANGUAGE_PACKS,
    autoDownloadDetected: DEFAULT_AUTO_DOWNLOAD_DETECTED,
    declinedLanguageOffers: [],
  };
}

function publicError(error) {
  const code = typeof error?.code === "string" ? error.code : "DOWNLOAD_FAILED";
  const messages = {
    DOWNLOAD_FAILED: "The language pack could not be downloaded. Check your connection and try again.",
    DOWNLOAD_TIMEOUT: "The language pack download timed out.",
    HTTP_ERROR: error?.message || "The language model server returned an error.",
    CHECKSUM_MISMATCH: "The downloaded model failed SHA-256 verification and was discarded.",
    SIZE_MISMATCH: "The downloaded model had an unexpected size and was discarded.",
    UNEXPECTED_CONTENT: "The download did not contain the expected language model data.",
    STORAGE_ERROR: "The downloaded language pack could not be saved.",
    INVALID_CATALOG: "The built-in language catalog is not valid.",
  };
  return { code, message: messages[code] ?? "The language pack download failed." };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class LanguagePackManager {
  constructor(options = {}) {
    this.cacheDir = assertSafeLanguageCacheDir(options.cacheDir ?? resolveLanguageCacheDir());
    const validated = validateLanguageCatalog(options.catalog ?? LANGUAGE_CATALOG);
    this.catalog = validated.entries;
    this.entryByCode = new Map(this.catalog.map((entry) => [entry.code, entry]));
    this.packsDir = path.join(this.cacheDir, "packs");
    this.tmpDir = path.join(this.cacheDir, "tmp");
    this.stateFile = path.join(this.cacheDir, "state.json");
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch?.bind(globalThis);
    this.now = typeof options.now === "function" ? options.now : Date.now;
    this.downloadTimeoutMs = Number.isFinite(options.downloadTimeoutMs)
      ? Math.max(1, options.downloadTimeoutMs)
      : DEFAULT_LANGUAGE_DOWNLOAD_TIMEOUT_MS;
    this.state = defaultState(this.catalog);
    this.jobs = new Map();
    this.verifiedFiles = new Map();
    this.lock = Promise.resolve();
    this.loaded = false;
    this.loadPromise = null;
    this.disposed = false;
  }

  withLock(operation) {
    const run = this.lock.then(operation, operation);
    this.lock = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  entry(code) {
    if (typeof code !== "string") return null;
    return this.entryByCode.get(code) ?? null;
  }

  publicJob(job) {
    const total = job.totalBytes;
    const percent = job.phase === "verifying"
      ? 100
      : Math.max(0, Math.min(100, Math.round((job.receivedBytes / total) * 100)));
    return {
      code: job.code,
      intent: job.intent,
      phase: job.phase,
      receivedBytes: job.receivedBytes,
      totalBytes: total,
      percent,
      error: job.error ? { ...job.error } : null,
    };
  }

  buildStatusLocked() {
    const jobs = {};
    for (const job of this.jobs.values()) jobs[job.code] = this.publicJob(job);
    const catalog = this.catalog.map((entry) => {
      const installed = entry.bundled || Object.prototype.hasOwnProperty.call(this.state.installed, entry.code);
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
    const languageSet = computeLanguageSet(this.catalog, this.state.active);
    return {
      schemaVersion: LANGUAGE_STATE_SCHEMA_VERSION,
      catalog,
      active: [...this.state.active],
      activateAfterDownload: this.state.activateAfterDownload,
      offerMissingLanguagePacks: this.state.offerMissingLanguagePacks,
      autoDownloadDetected: this.state.autoDownloadDetected,
      declinedLanguageOffers: [...this.state.declinedLanguageOffers],
      languageSet,
      jobs,
    };
  }

  cloneState(state) {
    return {
      schemaVersion: LANGUAGE_STATE_SCHEMA_VERSION,
      installed: Object.fromEntries(
        Object.entries(state.installed).map(([code, value]) => [code, { ...value }]),
      ),
      active: [...state.active],
      activateAfterDownload: state.activateAfterDownload !== false,
      offerMissingLanguagePacks: state.offerMissingLanguagePacks !== false,
      autoDownloadDetected: state.autoDownloadDetected === true,
      declinedLanguageOffers: Array.isArray(state.declinedLanguageOffers)
        ? [...state.declinedLanguageOffers]
        : [],
    };
  }

  nextState(overrides = {}) {
    const current = this.state;
    return {
      schemaVersion: LANGUAGE_STATE_SCHEMA_VERSION,
      installed: overrides.installed ?? current.installed,
      active: overrides.active ?? current.active,
      activateAfterDownload: overrides.activateAfterDownload ?? current.activateAfterDownload,
      offerMissingLanguagePacks: overrides.offerMissingLanguagePacks ?? current.offerMissingLanguagePacks,
      autoDownloadDetected: overrides.autoDownloadDetected ?? current.autoDownloadDetected,
      declinedLanguageOffers: overrides.declinedLanguageOffers ?? current.declinedLanguageOffers,
    };
  }

  autoDownloadAllowedLocked(code) {
    return this.state.offerMissingLanguagePacks === true &&
      this.state.autoDownloadDetected === true &&
      !this.state.declinedLanguageOffers.includes(code);
  }

  packDir(entry) {
    return path.join(this.packsDir, entry.code, entry.sha256);
  }

  packFile(entry) {
    return path.join(this.packDir(entry), languageFileName(entry.code));
  }

  async ensureLoadedLocked() {
    if (this.loaded) return;
    if (!this.loadPromise) {
      this.loadPromise = this.loadStateLocked().catch((error) => {
        this.loadPromise = null;
        throw error;
      });
    }
    await this.loadPromise;
    this.loaded = true;
  }

  async loadStateLocked() {
    try {
      await mkdir(this.packsDir, { recursive: true });
      await mkdir(this.tmpDir, { recursive: true });
    } catch (error) {
      throw new LanguagePackError("STORAGE_ERROR", "The language pack cache could not be created.", error);
    }
    await this.cleanupTemporaryDirectoriesLocked();

    let input = null;
    let stateExists = true;
    let needsWrite = false;
    try {
      const raw = await readFile(this.stateFile, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid state");
      input = parsed;
    } catch (error) {
      if (error?.code === "ENOENT") {
        stateExists = false;
      } else {
        needsWrite = true;
        await this.quarantineCorruptStateLocked();
      }
    }

    const sanitized = await this.sanitizeStateLocked(input);
    this.state = sanitized.state;
    const previousKey = input
      ? JSON.stringify({
          schemaVersion: input.schemaVersion,
          installed: input.installed,
          active: input.active,
          activateAfterDownload: input.activateAfterDownload,
          offerMissingLanguagePacks: input.offerMissingLanguagePacks,
          autoDownloadDetected: input.autoDownloadDetected,
          declinedLanguageOffers: input.declinedLanguageOffers,
        })
      : "";
    if (!stateExists || needsWrite || previousKey !== JSON.stringify(this.state)) {
      await this.writeStateLocked(this.state);
    }
  }

  async cleanupTemporaryDirectoriesLocked() {
    let names = [];
    try {
      names = await readdir(this.tmpDir);
    } catch {
      return;
    }
    for (const name of names) {
      try {
        await rm(path.join(this.tmpDir, name), { recursive: true, force: true });
      } catch {
        // A stale partial download is harmless and can be retried later.
      }
    }
  }

  async quarantineCorruptStateLocked() {
    try {
      const backup = path.join(this.cacheDir, `state.corrupt-${Date.now()}.json`);
      await rename(this.stateFile, backup);
    } catch {
      // The corrupt state is ignored even when a quarantine rename is unavailable.
    }
  }

  async sanitizeStateLocked(input) {
    const installed = {};
    let changed = false;
    const rawInstalled = input && typeof input.installed === "object" && !Array.isArray(input.installed)
      ? input.installed
      : {};
    for (const entry of this.catalog) {
      if (entry.bundled) continue;
      const stored = rawInstalled[entry.code];
      if (!stored || typeof stored !== "object" || Array.isArray(stored)) continue;
      if (
        stored.sha256 !== entry.sha256 ||
        stored.modelVersion !== entry.modelVersion ||
        stored.bytes !== entry.bytes
      ) {
        changed = true;
        continue;
      }
      if (!(await this.verifyPackFile(entry, this.packFile(entry)))) {
        changed = true;
        continue;
      }
      installed[entry.code] = {
        sha256: entry.sha256,
        modelVersion: entry.modelVersion,
        bytes: entry.bytes,
        installedAt: Number.isFinite(stored.installedAt) ? stored.installedAt : 0,
      };
    }
    const validCodes = new Set(this.catalog.filter((entry) => entry.bundled || installed[entry.code]).map((entry) => entry.code));
    const rawActive = input && Array.isArray(input.active) ? input.active : [];
    const active = this.catalog
      .filter((entry) => rawActive.includes(entry.code) && validCodes.has(entry.code))
      .map((entry) => entry.code);
    if (active.length === 0) {
      const fallback = defaultState(this.catalog).active;
      active.push(...fallback);
    }
    if (
      !Array.isArray(input?.active) ||
      active.length !== rawActive.length ||
      active.some((code, index) => code !== rawActive[index])
    ) {
      changed = true;
    }
    if (Object.keys(rawInstalled).length !== Object.keys(installed).length) changed = true;
    const rawActivateAfterDownload = input?.activateAfterDownload;
    const activateAfterDownload = rawActivateAfterDownload === false ? false : DEFAULT_ACTIVATE_AFTER_DOWNLOAD;
    if (
      typeof rawActivateAfterDownload !== "boolean" ||
      rawActivateAfterDownload !== activateAfterDownload
    ) {
      changed = true;
    }
    const rawOfferMissingLanguagePacks = input?.offerMissingLanguagePacks;
    const offerMissingLanguagePacks =
      rawOfferMissingLanguagePacks === false ? false : DEFAULT_OFFER_MISSING_LANGUAGE_PACKS;
    if (
      typeof rawOfferMissingLanguagePacks !== "boolean" ||
      rawOfferMissingLanguagePacks !== offerMissingLanguagePacks
    ) {
      changed = true;
    }
    const rawAutoDownloadDetected = input?.autoDownloadDetected;
    const autoDownloadDetected =
      rawAutoDownloadDetected === true ? true : DEFAULT_AUTO_DOWNLOAD_DETECTED;
    if (
      typeof rawAutoDownloadDetected !== "boolean" ||
      rawAutoDownloadDetected !== autoDownloadDetected
    ) {
      changed = true;
    }
    const rawDeclined = input?.declinedLanguageOffers;
    const rawDeclinedCodes = Array.isArray(rawDeclined)
      ? rawDeclined.filter((code) => typeof code === "string")
      : [];
    const declined = new Set(rawDeclinedCodes);
    const declinedLanguageOffers = this.catalog
      .filter((entry) => !entry.bundled && declined.has(entry.code))
      .map((entry) => entry.code);
    if (
      !Array.isArray(rawDeclined) ||
      JSON.stringify(rawDeclined) !== JSON.stringify(declinedLanguageOffers)
    ) {
      changed = true;
    }
    return {
      state: {
        schemaVersion: LANGUAGE_STATE_SCHEMA_VERSION,
        installed,
        active,
        activateAfterDownload,
        offerMissingLanguagePacks,
        autoDownloadDetected,
        declinedLanguageOffers,
      },
      changed,
    };
  }

  async reconcileInstalledLocked() {
    const installed = {};
    let changed = false;
    for (const [code, stored] of Object.entries(this.state.installed)) {
      const entry = this.entry(code);
      const validMetadata = entry && !entry.bundled &&
        stored.sha256 === entry.sha256 &&
        stored.modelVersion === entry.modelVersion &&
        stored.bytes === entry.bytes;
      if (!validMetadata || !(await this.verifyPackFile(entry, this.packFile(entry)))) {
        this.verifiedFiles.delete(this.packFile(entry ?? { code, sha256: stored.sha256 }));
        changed = true;
        continue;
      }
      installed[code] = { ...stored };
    }
    if (!changed) return false;
    const installedCodes = new Set([...this.catalog.filter((entry) => entry.bundled).map((entry) => entry.code), ...Object.keys(installed)]);
    let active = this.state.active.filter((code) => installedCodes.has(code));
    if (active.length === 0) active = catalogDefaultActive(this.catalog);
    this.state = {
      schemaVersion: LANGUAGE_STATE_SCHEMA_VERSION,
      installed,
      active,
      activateAfterDownload: this.state.activateAfterDownload,
      offerMissingLanguagePacks: this.state.offerMissingLanguagePacks,
      autoDownloadDetected: this.state.autoDownloadDetected,
      declinedLanguageOffers: [...this.state.declinedLanguageOffers],
    };
    await this.writeStateLocked(this.state);
    return true;
  }

  async writeStateLocked(state) {
    const tmpFile = path.join(
      this.cacheDir,
      `state.${process.pid}.${randomBytes(6).toString("hex")}.tmp`,
    );
    const activateAfterDownload = state.activateAfterDownload === false ? false : DEFAULT_ACTIVATE_AFTER_DOWNLOAD;
    const offerMissingLanguagePacks =
      state.offerMissingLanguagePacks === false ? false : DEFAULT_OFFER_MISSING_LANGUAGE_PACKS;
    const autoDownloadDetected =
      state.autoDownloadDetected === true ? true : DEFAULT_AUTO_DOWNLOAD_DETECTED;
    const declined = new Set(
      Array.isArray(state.declinedLanguageOffers) ? state.declinedLanguageOffers : [],
    );
    const declinedLanguageOffers = this.catalog
      .filter((entry) => !entry.bundled && declined.has(entry.code))
      .map((entry) => entry.code);
    const normalized = {
      schemaVersion: LANGUAGE_STATE_SCHEMA_VERSION,
      installed: state.installed,
      active: state.active,
      activateAfterDownload,
      offerMissingLanguagePacks,
      autoDownloadDetected,
      declinedLanguageOffers,
    };
    const text = JSON.stringify({
      ...normalized,
    }, null, 2) + "\n";
    let handle;
    try {
      handle = await open(tmpFile, "wx");
      await handle.writeFile(text, "utf8");
      await handle.sync();
      await handle.close();
      handle = null;
      await rename(tmpFile, this.stateFile);
      this.state = this.cloneState(normalized);
    } catch (error) {
      if (handle) await handle.close().catch(() => {});
      await rm(tmpFile, { force: true }).catch(() => {});
      throw new LanguagePackError("STORAGE_ERROR", "The language pack settings could not be saved.", error);
    }
  }

  async verifyPackFile(entry, file) {
    try {
      const info = await stat(file);
      if (!info.isFile() || info.size !== entry.bytes) {
        this.verifiedFiles.delete(file);
        return false;
      }
      const signature = `${info.size}:${info.mtimeMs}`;
      const cached = this.verifiedFiles.get(file);
      if (cached && cached.signature === signature && cached.sha256 === entry.sha256) return true;
      const bytes = await readFile(file);
      if (bytes.length !== entry.bytes || sha256Hex(bytes) !== entry.sha256) {
        this.verifiedFiles.delete(file);
        return false;
      }
      this.verifiedFiles.set(file, { signature, sha256: entry.sha256 });
      return true;
    } catch {
      this.verifiedFiles.delete(file);
      return false;
    }
  }

  async init() {
    return this.withLock(async () => {
      await this.ensureLoadedLocked();
      await this.reconcileInstalledLocked();
    });
  }

  async getStatus() {
    return this.withLock(async () => {
      await this.ensureLoadedLocked();
      await this.reconcileInstalledLocked();
      return this.buildStatusLocked();
    });
  }

  async startDownload(code, options = {}) {
    const entry = this.entry(code);
    if (!entry) throw new LanguagePackError("UNKNOWN_LANGUAGE", "That language is not in the supported catalog.");
    if (this.disposed) throw new LanguagePackError("DISPOSED", "The language pack manager is no longer available.");
    const intent = options && options.intent !== undefined ? options.intent : "manual";
    if (typeof intent !== "string" || !DOWNLOAD_INTENTS.includes(intent)) {
      throw new LanguagePackError("INVALID_REQUEST", "Unknown language-pack download intent.");
    }
    let startedJob = null;
    const result = await this.withLock(async () => {
      await this.ensureLoadedLocked();
      await this.reconcileInstalledLocked();
      if (entry.bundled) throw new LanguagePackError("ALREADY_BUNDLED", "That language is already included offline.");
      if (intent === "auto") {
        if (this.state.offerMissingLanguagePacks !== true || this.state.autoDownloadDetected !== true) {
          throw new LanguagePackError(
            "AUTO_DOWNLOAD_DISABLED",
            "Automatic language-pack downloads are disabled.",
          );
        }
        if (this.state.declinedLanguageOffers.includes(code)) {
          throw new LanguagePackError("OFFER_DECLINED", "Language-pack offers are disabled for this language.");
        }
      }
      if (this.state.installed[code]) {
        if (intent === "offer" && !this.state.active.includes(code)) {
          const active = this.catalog
            .filter((candidate) => candidate.code === code || this.state.active.includes(candidate.code))
            .map((candidate) => candidate.code);
          await this.writeStateLocked(this.nextState({ active }));
        }
        return { statusCode: 200, status: this.buildStatusLocked() };
      }
      const existing = this.jobs.get(code);
      if (existing && existing.phase !== "error") {
        if (intent === "offer" && existing.intent !== "offer") {
          existing.intent = "offer";
        }
        return { statusCode: 202, status: this.buildStatusLocked() };
      }
      if (existing) this.jobs.delete(code);
      const controller = new AbortController();
      const job = {
        code,
        intent,
        phase: "downloading",
        receivedBytes: 0,
        totalBytes: entry.bytes,
        controller,
        cancelled: false,
        error: null,
        startedAt: this.now(),
        done: null,
      };
      this.jobs.set(code, job);
      startedJob = job;
      return { statusCode: 202, status: this.buildStatusLocked() };
    });
    if (startedJob) {
      const task = this.runDownload(startedJob, entry);
      startedJob.done = task;
      task.catch(() => {});
    }
    return result;
  }

  throwIfAborted(signal) {
    if (!signal?.aborted) return;
    if (signal.reason instanceof LanguagePackError) throw signal.reason;
    throw new LanguagePackError("CANCELLED", "Download was cancelled.");
  }

  classifyFetchFailure(error, signal) {
    if (error instanceof LanguagePackError) return error;
    if (signal?.reason instanceof LanguagePackError) return signal.reason;
    if (signal?.aborted) return new LanguagePackError("CANCELLED", "Download was cancelled.", error);
    if (error?.name === "AbortError") return new LanguagePackError("DOWNLOAD_TIMEOUT", "The download timed out.", error);
    return new LanguagePackError(
      "DOWNLOAD_FAILED",
      "The language pack could not be downloaded. Check your connection and try again.",
      error,
    );
  }

  async runDownload(job, entry) {
    const signal = job.controller.signal;
    const timeoutId = setTimeout(() => {
      if (!job.cancelled && (job.phase === "downloading" || job.phase === "verifying")) {
        job.controller.abort(new LanguagePackError("DOWNLOAD_TIMEOUT", "The language pack download timed out."));
      }
    }, this.downloadTimeoutMs);
    timeoutId.unref?.();
    let downloaded = null;
    try {
      downloaded = await this.downloadToCache(entry, {
        signal,
        onProgress: (received) => {
          if (!job.cancelled && job.phase === "downloading") {
            job.receivedBytes = Math.max(0, Math.min(entry.bytes, received));
          }
        },
        onPhase: (phase) => {
          if (!job.cancelled) job.phase = phase;
        },
      });
      this.throwIfAborted(signal);
      if (job.cancelled) throw new LanguagePackError("CANCELLED", "Download was cancelled.");
      await this.withLock(async () => {
        await this.ensureLoadedLocked();
        if (job.cancelled || this.jobs.get(entry.code) !== job) {
          throw new LanguagePackError("CANCELLED", "Download was cancelled.");
        }
        try {
          if (
            job.intent === "auto" &&
            !this.autoDownloadAllowedLocked(entry.code)
          ) {
            throw new LanguagePackError("CANCELLED", "Download was cancelled.");
          }
          await this.commitInstalledLocked(entry, job);
          this.jobs.delete(entry.code);
        } catch (error) {
          if (downloaded?.created) {
            await rm(this.packDir(entry), { recursive: true, force: true }).catch(() => {});
            this.verifiedFiles.delete(this.packFile(entry));
          }
          throw error;
        }
      });
    } catch (error) {
      if (this.jobs.get(entry.code) === job) {
        if (job.cancelled || error?.code === "CANCELLED") {
          this.jobs.delete(entry.code);
        } else {
          const failure = this.classifyFetchFailure(error, signal);
          job.phase = "error";
          job.controller = null;
          job.error = publicError(failure);
          job.receivedBytes = Math.min(job.receivedBytes, entry.bytes);
        }
      }
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async downloadToCache(entry, hooks) {
    const { signal, onProgress, onPhase } = hooks;
    if (typeof this.fetchImpl !== "function") {
      throw new LanguagePackError("DOWNLOAD_FAILED", "Network download is unavailable.");
    }
    let parsed;
    try {
      parsed = new URL(entry.sourceUrl);
    } catch {
      throw new LanguagePackError("INVALID_CATALOG", "The pinned language source URL is invalid.");
    }
    if (parsed.protocol !== "https:") {
      throw new LanguagePackError("INVALID_CATALOG", "Language packs can only be downloaded over HTTPS.");
    }
    await mkdir(this.tmpDir, { recursive: true });
    let tempDir = null;
    try {
      tempDir = await mkdtemp(path.join(this.tmpDir, `${entry.code}-`));
      const tempFile = path.join(tempDir, languageFileName(entry.code));
      let response;
      try {
        response = await this.fetchImpl(entry.sourceUrl, {
          method: "GET",
          redirect: "error",
          signal,
          headers: {
            Accept: "application/gzip",
            "Accept-Encoding": "identity",
            "User-Agent": "dsh-image-text-select",
          },
        });
      } catch (error) {
        throw this.classifyFetchFailure(error, signal);
      }
      if (!response || typeof response.status !== "number") {
        throw new LanguagePackError("DOWNLOAD_FAILED", "The language model server did not respond.");
      }
      if (response.status !== 200) {
        throw new LanguagePackError(
          "HTTP_ERROR",
          `The language model server returned HTTP ${response.status}.`,
        );
      }
      const contentType = String(response.headers?.get?.("content-type") ?? "")
        .split(";")[0]
        .trim()
        .toLowerCase();
      if (contentType !== "" && !ALLOWED_CONTENT_TYPES.has(contentType)) {
        throw new LanguagePackError("UNEXPECTED_CONTENT", "The download was not language model data.");
      }
      const contentLengthHeader = response.headers?.get?.("content-length");
      if (contentLengthHeader !== null && contentLengthHeader !== undefined) {
        const contentLength = Number(contentLengthHeader);
        if (!Number.isSafeInteger(contentLength) || contentLength < 0) {
          throw new LanguagePackError("DOWNLOAD_FAILED", "The download response had an invalid length.");
        }
        if (
          contentLength > MAX_LANGUAGE_PACK_BYTES ||
          contentLength > entry.bytes ||
          contentLength !== entry.bytes
        ) {
          throw new LanguagePackError("SIZE_MISMATCH", "The download size did not match the pinned catalog.");
        }
      }
      if (!response.body || typeof response.body[Symbol.asyncIterator] !== "function") {
        throw new LanguagePackError("DOWNLOAD_FAILED", "The download response had no readable body.");
      }
      const hash = createHash("sha256");
      let received = 0;
      const handle = await open(tempFile, "wx");
      try {
        for await (const chunk of response.body) {
          this.throwIfAborted(signal);
          const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          received += bytes.length;
          if (received > entry.bytes || received > MAX_LANGUAGE_PACK_BYTES) {
            throw new LanguagePackError("SIZE_MISMATCH", "The download exceeded the pinned model size.");
          }
          hash.update(bytes);
          await handle.write(bytes);
          onProgress?.(received);
        }
        await handle.sync();
      } finally {
        await handle.close().catch(() => {});
      }
      this.throwIfAborted(signal);
      if (received !== entry.bytes) {
        throw new LanguagePackError("SIZE_MISMATCH", "The download ended before the pinned model size.");
      }
      onPhase?.("verifying");
      const digest = hash.digest("hex");
      if (digest !== entry.sha256) {
        throw new LanguagePackError("CHECKSUM_MISMATCH", "The downloaded model checksum did not match.");
      }
      this.throwIfAborted(signal);
      if (onProgress) onProgress(entry.bytes);
      const targetFile = this.packFile(entry);
      const targetDir = this.packDir(entry);
      await mkdir(path.dirname(targetDir), { recursive: true });
      if (await this.verifyPackFile(entry, targetFile)) {
        return { targetFile, created: false };
      }
      await rm(targetDir, { recursive: true, force: true });
      this.throwIfAborted(signal);
      try {
        await rename(tempDir, targetDir);
      } catch {
        if (await this.verifyPackFile(entry, targetFile)) return { targetFile, created: false };
        throw new LanguagePackError("STORAGE_ERROR", "The downloaded language pack could not be installed.");
      }
      this.verifiedFiles.delete(targetFile);
      return { targetFile, created: true };
    } catch (error) {
      throw this.classifyFetchFailure(error, signal);
    } finally {
      if (tempDir) await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async commitInstalledLocked(entry, job = null) {
    const installed = {
      ...this.state.installed,
      [entry.code]: {
        sha256: entry.sha256,
        modelVersion: entry.modelVersion,
        bytes: entry.bytes,
        installedAt: this.now(),
      },
    };
    const intent = job?.intent ?? "manual";
    let activate = false;
    if (intent === "offer") {
      activate = true;
    } else if (intent === "auto") {
      activate = this.autoDownloadAllowedLocked(entry.code);
    } else {
      activate = this.state.activateAfterDownload !== false;
    }
    let active = [...this.state.active];
    if (activate) {
      const requested = new Set([...active, entry.code]);
      active = this.catalog.filter((candidate) => requested.has(candidate.code)).map((candidate) => candidate.code);
    }
    await this.writeStateLocked(this.nextState({ installed, active }));
    // Best-effort garbage collection of older versions of the same language.
    const langDir = path.join(this.packsDir, entry.code);
    try {
      for (const name of await readdir(langDir)) {
        if (name === entry.sha256) continue;
        await rm(path.join(langDir, name), { recursive: true, force: true }).catch(() => {});
      }
    } catch {
      // Orphaned old versions are harmless.
    }
  }

  async cancelDownload(code) {
    if (!this.entry(code)) {
      throw new LanguagePackError("UNKNOWN_LANGUAGE", "That language is not in the supported catalog.");
    }
    let done = null;
    await this.withLock(async () => {
      await this.ensureLoadedLocked();
      const job = this.jobs.get(code);
      if (!job || job.phase === "error" || job.cancelled) return;
      job.cancelled = true;
      job.phase = "cancelling";
      done = job.done;
      try {
        job.controller.abort(new LanguagePackError("CANCELLED", "Download was cancelled."));
      } catch {
        // The signal was already aborted.
      }
    });
    if (done) {
      let timer;
      try {
        await Promise.race([
          Promise.resolve(done).catch(() => {}),
          new Promise((resolve) => {
            timer = setTimeout(resolve, 5_000);
            timer.unref?.();
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
    return this.getStatus();
  }

  async remove(code) {
    const entry = this.entry(code);
    if (!entry) throw new LanguagePackError("UNKNOWN_LANGUAGE", "That language is not in the supported catalog.");
    if (entry.bundled) {
      throw new LanguagePackError("BUNDLED_LANGUAGE", "Bundled offline languages cannot be removed.");
    }
    return this.withLock(async () => {
      await this.ensureLoadedLocked();
      const job = this.jobs.get(code);
      if (job && job.phase !== "error") {
        throw new LanguagePackError("DOWNLOAD_IN_PROGRESS", "Cancel the download before removing this language.");
      }
      if (job?.phase === "error") this.jobs.delete(code);
      await this.reconcileInstalledLocked();
      if (!this.state.installed[code]) return this.buildStatusLocked();
      const installed = { ...this.state.installed };
      delete installed[code];
      let active = this.state.active.filter((candidate) => candidate !== code);
      if (active.length === 0) active = catalogDefaultActive(this.catalog);
      await this.writeStateLocked({
        ...this.nextState({ installed, active }),
      });
      this.verifiedFiles.delete(this.packFile(entry));
      await rm(path.join(this.packsDir, code), { recursive: true, force: true }).catch(() => {});
      return this.buildStatusLocked();
    });
  }

  async setActive(languages) {
    if (!Array.isArray(languages) || languages.length === 0) {
      throw new LanguagePackError("INVALID_LANGUAGE_SET", "Choose at least one installed OCR language.");
    }
    const requested = [];
    for (const code of languages) {
      if (typeof code !== "string" || !this.entry(code)) {
        throw new LanguagePackError("UNKNOWN_LANGUAGE", "That language is not in the supported catalog.");
      }
      if (requested.includes(code)) {
        throw new LanguagePackError("INVALID_LANGUAGE_SET", "Each active language may be listed only once.");
      }
      requested.push(code);
    }
    return this.withLock(async () => {
      await this.ensureLoadedLocked();
      await this.reconcileInstalledLocked();
      for (const code of requested) {
        const entry = this.entry(code);
        if (!entry.bundled && !this.state.installed[code]) {
          throw new LanguagePackError("NOT_INSTALLED", "Download that language pack before activating it.");
        }
      }
      const active = this.catalog
        .filter((entry) => requested.includes(entry.code))
        .map((entry) => entry.code);
      await this.writeStateLocked({
        ...this.nextState({ active }),
      });
      return this.buildStatusLocked();
    });
  }

  /** Validate and persist any subset of boolean language-pack preferences. */
  async setPreferences(preferences) {
    if (!preferences || typeof preferences !== "object" || Array.isArray(preferences)) {
      throw new LanguagePackError("INVALID_SETTING", "Language-pack preferences must be an object.");
    }
    const allowed = ["activateAfterDownload", "offerMissingLanguagePacks", "autoDownloadDetected"];
    const updates = {};
    let hasRecognized = false;
    for (const key of allowed) {
      if (!Object.prototype.hasOwnProperty.call(preferences, key)) continue;
      hasRecognized = true;
      if (typeof preferences[key] !== "boolean") {
        throw new LanguagePackError("INVALID_SETTING", "Language-pack preferences must be true or false.");
      }
      updates[key] = preferences[key];
    }
    if (!hasRecognized) {
      throw new LanguagePackError("INVALID_SETTING", "Choose at least one language-pack preference.");
    }
    const { status, pending } = await this.withLock(async () => {
      await this.ensureLoadedLocked();
      await this.reconcileInstalledLocked();
      const next = {
        activateAfterDownload: this.state.activateAfterDownload,
        offerMissingLanguagePacks: this.state.offerMissingLanguagePacks,
        autoDownloadDetected: this.state.autoDownloadDetected,
        ...updates,
      };
      const changed =
        next.activateAfterDownload !== this.state.activateAfterDownload ||
        next.offerMissingLanguagePacks !== this.state.offerMissingLanguagePacks ||
        next.autoDownloadDetected !== this.state.autoDownloadDetected;
      if (changed) {
        await this.writeStateLocked(this.nextState(next));
      }
      const waiting = [];
      if (!next.offerMissingLanguagePacks || !next.autoDownloadDetected) {
        for (const job of this.jobs.values()) {
          if (job.intent !== "auto" || job.cancelled) continue;
          if (job.phase !== "downloading" && job.phase !== "verifying") continue;
          job.cancelled = true;
          job.phase = "cancelling";
          try {
            job.controller?.abort(new LanguagePackError("CANCELLED", "Download was cancelled."));
          } catch {
            // Already aborted.
          }
          if (job.done) waiting.push(Promise.resolve(job.done).catch(() => {}));
        }
      }
      return { status: this.buildStatusLocked(), pending: waiting };
    });
    if (pending.length > 0) {
      let timer;
      try {
        await Promise.race([
          Promise.all(pending),
          new Promise((resolve) => {
            timer = setTimeout(resolve, 5_000);
            timer.unref?.();
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      return this.getStatus();
    }
    return status;
  }

  /**
   * Persist whether a future successful download adds its language to the
   * active OCR set. This changes only download completion behavior; it never
   * activates or deactivates languages that are already installed.
   */
  async setActivateAfterDownload(enabled) {
    if (typeof enabled !== "boolean") {
      throw new LanguagePackError("INVALID_SETTING", "The automatic activation setting must be true or false.");
    }
    return this.setPreferences({ activateAfterDownload: enabled });
  }

  async setOfferMissingLanguagePacks(enabled) {
    if (typeof enabled !== "boolean") {
      throw new LanguagePackError("INVALID_SETTING", "The missing-language offer setting must be true or false.");
    }
    return this.setPreferences({ offerMissingLanguagePacks: enabled });
  }

  async setAutoDownloadDetected(enabled) {
    if (typeof enabled !== "boolean") {
      throw new LanguagePackError("INVALID_SETTING", "The automatic download setting must be true or false.");
    }
    return this.setPreferences({ autoDownloadDetected: enabled });
  }

  /** Permanently suppress missing-language offers for one catalog code. */
  async declineLanguageOffer(code) {
    const entry = this.entry(code);
    if (!entry) throw new LanguagePackError("UNKNOWN_LANGUAGE", "That language is not in the supported catalog.");
    if (entry.bundled) {
      throw new LanguagePackError("BUNDLED_LANGUAGE", "Bundled offline languages cannot be declined.");
    }
    return this.withLock(async () => {
      await this.ensureLoadedLocked();
      await this.reconcileInstalledLocked();
      if (this.state.declinedLanguageOffers.includes(code)) return this.buildStatusLocked();
      const declined = new Set([...this.state.declinedLanguageOffers, code]);
      const declinedLanguageOffers = this.catalog
        .filter((candidate) => !candidate.bundled && declined.has(candidate.code))
        .map((candidate) => candidate.code);
      await this.writeStateLocked(this.nextState({ declinedLanguageOffers }));
      return this.buildStatusLocked();
    });
  }

  async invalidateInstalledLocked(code) {
    if (!this.state.installed[code]) return;
    const installed = { ...this.state.installed };
    delete installed[code];
    let active = this.state.active.filter((candidate) => candidate !== code);
    if (active.length === 0) active = catalogDefaultActive(this.catalog);
    await this.writeStateLocked({
      ...this.nextState({ installed, active }),
    });
  }

  /** Read an installed non-bundled model only after re-verifying catalog bytes. */
  async readInstalledModel(code) {
    const entry = this.entry(code);
    if (!entry || entry.bundled) return null;
    return this.withLock(async () => {
      await this.ensureLoadedLocked();
      if (!this.state.installed[code]) return null;
      const file = this.packFile(entry);
      if (!(await this.verifyPackFile(entry, file))) {
        await this.invalidateInstalledLocked(code);
        return null;
      }
      let bytes;
      try {
        bytes = await readFile(file);
      } catch {
        await this.invalidateInstalledLocked(code);
        return null;
      }
      if (bytes.length !== entry.bytes || sha256Hex(bytes) !== entry.sha256) {
        await this.invalidateInstalledLocked(code);
        return null;
      }
      return { bytes, entry };
    });
  }

  async dispose() {
    this.disposed = true;
    const pending = [];
    for (const job of this.jobs.values()) {
      if (job.phase === "downloading" || job.phase === "verifying" || job.phase === "cancelling") {
        job.cancelled = true;
        try {
          job.controller.abort(new LanguagePackError("CANCELLED", "Download was cancelled."));
        } catch {
          // Already aborted.
        }
        if (job.done) pending.push(Promise.resolve(job.done).catch(() => {}));
      }
    }
    if (pending.length > 0) await Promise.race([Promise.all(pending), delay(2_000)]);
  }
}

function catalogDefaultActive(catalog) {
  return catalog.filter((entry) => DEFAULT_ACTIVE_LANGUAGES.includes(entry.code)).map((entry) => entry.code);
}

/** Parse a bounded JSON request body from a Node IncomingMessage-like stream. */
export async function readJsonBody(request, limit = JSON_BODY_LIMIT) {
  let total = 0;
  const chunks = [];
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += bytes.length;
    if (total > limit) {
      throw new LanguagePackError("BODY_TOO_LARGE", "The request body was too large.");
    }
    chunks.push(bytes);
  }
  if (total === 0) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("not an object");
    }
    return value;
  } catch {
    throw new LanguagePackError("INVALID_JSON", "The request body was not valid JSON.");
  }
}
