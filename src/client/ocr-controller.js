/**
 * Lazy, warm, local-only Tesseract.js worker controller.
 * All worker/core/language URLs are resolved beneath the plugin asset route;
 * Tesseract's CDN defaults are never used.
 */
import { createWorker, OEM } from "tesseract.js";
import { OCR_LANGUAGES, timeoutForDevice } from "./constants.js";
import { languageSetFromCodes } from "../host/catalog.js";

export class OcrError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = "OcrError";
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

function messageOf(error) {
  if (error === null || error === undefined) return "";
  if (typeof error === "string") return error;
  if (typeof error.message === "string") return error.message;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function classifyFailure(error) {
  const message = messageOf(error);
  // Asset failures usually mention fetch/importScripts/a 4xx or missing file.
  if (/fetch|network|importScripts|TesseractCore|worker|status\s*[45]\d\d|not found|failed to load/i.test(message)) {
    return { code: "ASSET", message };
  }
  return { code: "WORKER", message };
}

export class OcrController {
  constructor(options) {
    if (!options || typeof options.assetBase !== "string" || options.assetBase === "") {
      throw new TypeError("OcrController requires an assetBase URL.");
    }
    this.assetBase = options.assetBase.endsWith("/") ? options.assetBase : options.assetBase + "/";
    this.languageSet = options.languageSet ?? languageSetFromCodes(options.languages ?? OCR_LANGUAGES);
    this.languages = this.languageSet.languageString;
    this.modelBase = options.modelBase ?? new URL("../language-models/", this.assetBase).href;
    this.timeoutMs = options.timeoutMs ?? timeoutForDevice();
    this.createWorkerImpl = options.createWorkerImpl ?? createWorker;
    this.worker = null;
    this.workerPromise = null;
    this.token = 0;
    this.busy = false;
    this.progressListener = null;
    this.disposed = false;
  }

  paths() {
    return {
      workerPath: new URL("runtime/worker.min.js", this.assetBase).href,
      // Directory path: Tesseract.js-core v7 selects relaxed-SIMD, SIMD, or
      // scalar LSTM itself. All three variants are bundled and allow-listed.
      corePath: new URL("runtime/", this.assetBase).href,
      // Every model is fetched from the authenticated, catalog-validated
      // route. Bundled eng/chi_sim are still served locally by that route;
      // installed packs come from the persistent plugin cache.
      langPath: this.modelBase,
    };
  }

  terminateHandle(worker) {
    if (!worker) return;
    try {
      const result = worker.terminate();
      if (result && typeof result.catch === "function") result.catch(() => {});
    } catch {
      // Already terminated.
    }
  }

  dropWorker() {
    const worker = this.worker;
    this.worker = null;
    this.workerPromise = null;
    this.terminateHandle(worker);
    // A still-creating worker observes the changed token and terminates itself.
  }

  /** Abort current work; the next request creates a fresh worker. */
  cancel() {
    this.token += 1;
    this.busy = false;
    this.progressListener = null;
    this.dropWorker();
  }

  dispose() {
    this.disposed = true;
    this.cancel();
  }

  /**
   * Change the active language/model set. A warm worker is discarded only when
   * the language codes or their pinned model identities actually changed.
   * The next recognize() lazily creates a worker for exactly these languages.
   */
  setLanguageSet(next) {
    if (!next || typeof next.languageString !== "string" || typeof next.fingerprint !== "string") {
      throw new TypeError("setLanguageSet requires a computed language set.");
    }
    if (next.fingerprint === this.languageSet.fingerprint && next.languageString === this.languageSet.languageString) {
      return false;
    }
    this.languageSet = next;
    this.languages = next.languageString;
    this.cancel();
    return true;
  }

  getWorker(token) {
    if (this.worker) return Promise.resolve(this.worker);
    if (this.workerPromise) return this.workerPromise;
    const promise = this.create(token).then((worker) => {
      if (this.token !== token || this.disposed) {
        this.terminateHandle(worker);
        throw new OcrError("CANCELLED", "OCR was cancelled.");
      }
      this.worker = worker;
      return worker;
    });
    this.workerPromise = promise;
    promise
      .finally(() => {
        if (this.workerPromise === promise) this.workerPromise = null;
      })
      .catch(() => {});
    return promise;
  }

  async create(token) {
    const paths = this.paths();
    const languages = this.languageSet.languageString;
    let rejectEarly;
    const earlyFailure = new Promise((_, reject) => {
      rejectEarly = reject;
    });
    const options = {
      ...paths,
      workerBlobURL: false,
      gzip: true,
      // Our normalized result cache is the persistent cache. Disabling the
      // worker's duplicate traineddata cache avoids private-mode quota noise.
      cacheMethod: "none",
      logger: (message) => {
        if (this.token !== token || this.disposed) return;
        if (typeof this.progressListener === "function") {
          this.progressListener({
            status: typeof message?.status === "string" ? message.status : "",
            progress: Number.isFinite(message?.progress) ? message.progress : 0,
          });
        }
      },
      errorHandler: (error) => {
        try {
          rejectEarly(new Error(messageOf(error) || "Tesseract worker error"));
        } catch {
          // Promise already settled; later worker errors surface via recognize().
        }
      },
    };
    // Use the engine's default page segmentation for the first pass: it is
    // strongest on mixed paragraphs and even slightly tilted scans. If it
    // returns no text at all, recognize() retries with PSM 3 for tables/layout.
    const created = this.createWorkerImpl(languages, OEM.LSTM_ONLY, options);
    // createWorker v7 intentionally swallows some internal promise rejections;
    // errorHandler turns those into a fast, actionable rejection for Retry.
    const worker = await Promise.race([created, earlyFailure]);
    return worker;
  }

  /**
   * Recognize one Blob/canvas. Only one request is in flight at a time; callers
   * additionally guard asynchronous results with their own image epoch.
   *
   * @param {Blob|HTMLCanvasElement} image
   * @param {{onProgress?: (message:{status:string,progress:number})=>void}} hooks
   * @returns {Promise<object>} raw Tesseract `data` including `blocks`.
   */
  async recognize(image, hooks = {}) {
    if (this.disposed) throw new OcrError("CANCELLED", "OCR controller was disposed.");
    if (this.busy) throw new OcrError("BUSY", "Recognition is already running.");
    this.busy = true;
    const token = ++this.token;
    this.progressListener = typeof hooks.onProgress === "function" ? hooks.onProgress : null;
    let timeoutId;
    let timedOut = false;

    const work = (async () => {
      const worker = await this.getWorker(token);
      if (this.token !== token) throw new OcrError("CANCELLED", "OCR was cancelled.");
      let response = await worker.recognize(image, {}, { blocks: true, text: true });
      if (this.token !== token) throw new OcrError("CANCELLED", "OCR was cancelled.");
      if (isEmptyRecognition(response?.data)) {
        // Some ruled tables return no rows under the default single-block
        // segmentation. A per-call PSM 3 override is automatically restored
        // by Tesseract.js, so later images return to the primary defaults.
        response = await worker.recognize(
          image,
          { tessedit_pageseg_mode: "3", preserve_interword_spaces: "1" },
          { blocks: true, text: true },
        );
      }
      if (this.token !== token) throw new OcrError("CANCELLED", "OCR was cancelled.");
      if (!response || !response.data) throw new Error("Tesseract returned no result data.");
      return response.data;
    })();

    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        this.token += 1;
        this.busy = false;
        this.progressListener = null;
        this.dropWorker();
        reject(new OcrError("TIMEOUT", "OCR timed out."));
      }, this.timeoutMs);
    });

    try {
      const data = await Promise.race([work, timeout]);
      if (token !== this.token) throw new OcrError("CANCELLED", "OCR was cancelled.");
      return data;
    } catch (error) {
      if (timedOut) throw new OcrError("TIMEOUT", "OCR timed out.");
      if (error instanceof OcrError) throw error;
      if (token !== this.token) throw new OcrError("CANCELLED", "OCR was cancelled.");
      const hadWarmWorker = this.worker !== null;
      // A failed/partially initialized worker is never reused.
      this.token += 1;
      this.busy = false;
      this.progressListener = null;
      this.dropWorker();
      const failure = classifyFailure(error);
      const code = !hadWarmWorker && failure.code === "WORKER" ? "ASSET" : failure.code;
      throw new OcrError(code, failure.message || "OCR failed.", error);
    } finally {
      clearTimeout(timeoutId);
      if (token === this.token) {
        this.busy = false;
        this.progressListener = null;
      }
      work.catch(() => {});
    }
  }
}

export function isEmptyRecognition(data) {
  if (!data) return true;
  if (typeof data.text === "string" && data.text.trim() !== "") return false;
  for (const block of Array.isArray(data.blocks) ? data.blocks : []) {
    for (const paragraph of Array.isArray(block?.paragraphs) ? block.paragraphs : []) {
      for (const line of Array.isArray(paragraph?.lines) ? paragraph.lines : []) {
        if (Array.isArray(line?.words) && line.words.some((word) => String(word?.text ?? "").trim() !== "")) return false;
      }
    }
  }
  return true;
}
