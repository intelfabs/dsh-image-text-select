/**
 * Short-lived Tesseract.js OSD worker for renderer-local script detection.
 *
 * It is intentionally separate from OcrController so the warm OCR worker and
 * its epoch/cancel handling remain untouched. Every call creates its own
 * Legacy-core worker, loads the authenticated local `osd` asset, runs
 * `worker.detect()`, and terminates the worker in all outcomes.
 */
import { createWorker, OEM } from "tesseract.js";

export const OSD_LANGUAGE = "osd";
export const OSD_TIMEOUT_MS = 60_000;

export class OsdError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = "OsdError";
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

export class OsdDetector {
  constructor(options = {}) {
    if (typeof options.assetBase !== "string" || options.assetBase === "") {
      throw new TypeError("OsdDetector requires an assetBase URL.");
    }
    this.assetBase = options.assetBase.endsWith("/") ? options.assetBase : options.assetBase + "/";
    this.timeoutMs = Number.isFinite(options.timeoutMs)
      ? Math.max(1, options.timeoutMs)
      : OSD_TIMEOUT_MS;
    this.createWorkerImpl = options.createWorkerImpl ?? createWorker;
    this.jobs = new Set();
    this.disposed = false;
  }

  paths() {
    return {
      workerPath: new URL("runtime/worker.min.js", this.assetBase).href,
      corePath: new URL("runtime/", this.assetBase).href,
      // OSD is a bundled immutable runtime asset, not a downloadable language
      // pack, so it comes from the authenticated asset allow-list.
      langPath: new URL("lang/", this.assetBase).href,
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

  stopJob(job, reason) {
    if (job.cancelled) return;
    job.cancelled = true;
    job.reason = reason;
    const worker = job.worker;
    job.worker = null;
    this.terminateHandle(worker);
    const error = reason === "TIMEOUT"
      ? new OsdError("TIMEOUT", "Language detection timed out.")
      : new OsdError("CANCELLED", "Language detection was cancelled.");
    try {
      job.rejectEarly?.(error);
    } catch {
      // Already settled.
    }
  }

  /**
   * Detect script/orientation for one prepared image. Resolves with the
   * Tesseract `DetectData` object (or null); rejects with OsdError on timeout,
   * cancellation, or worker failure.
   */
  detect(image, hooks = {}) {
    if (this.disposed) {
      return Promise.reject(new OsdError("CANCELLED", "Language detection was cancelled."));
    }
    const job = { cancelled: false, reason: "", worker: null, rejectEarly: null };
    const early = new Promise((_, reject) => {
      job.rejectEarly = reject;
    });
    early.catch(() => {});
    this.jobs.add(job);
    let timer = 0;

    const work = (async () => {
      const options = {
        ...this.paths(),
        workerBlobURL: false,
        gzip: true,
        // The renderer keeps no OSD cache; the worker is terminated after use.
        cacheMethod: "none",
        logger: (message) => {
          if (job.cancelled) return;
          try {
            hooks.onProgress?.(message);
          } catch {
            // Progress reporting must not affect detection.
          }
        },
        errorHandler: (error) => {
          if (job.cancelled) return;
          try {
            job.rejectEarly?.(new Error(messageOf(error) || "OSD worker error"));
          } catch {
            // The early promise is already settled.
          }
        },
      };
      const created = Promise.resolve().then(() =>
        this.createWorkerImpl(OSD_LANGUAGE, OEM.TESSERACT_ONLY, options),
      );
      created.catch(() => {});
      created
        .then((worker) => {
          job.worker = worker;
          if (job.cancelled) this.terminateHandle(worker);
        })
        .catch(() => {});
      const worker = await Promise.race([created, early]);
      if (job.cancelled) {
        throw new OsdError(job.reason === "TIMEOUT" ? "TIMEOUT" : "CANCELLED", "Language detection stopped.");
      }
      const detection = Promise.resolve().then(() => worker.detect(image));
      detection.catch(() => {});
      const response = await Promise.race([detection, early]);
      if (job.cancelled) {
        throw new OsdError(job.reason === "TIMEOUT" ? "TIMEOUT" : "CANCELLED", "Language detection stopped.");
      }
      return response?.data ?? null;
    })();

    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        this.stopJob(job, "TIMEOUT");
        reject(new OsdError("TIMEOUT", "Language detection timed out."));
      }, this.timeoutMs);
      timer.unref?.();
    });

    return Promise.race([work, timeout])
      .catch((error) => {
        if (job.reason === "TIMEOUT") {
          throw new OsdError("TIMEOUT", "Language detection timed out.");
        }
        if (job.reason === "CANCELLED" || error?.code === "CANCELLED") {
          throw new OsdError("CANCELLED", "Language detection was cancelled.");
        }
        throw new OsdError("FAILED", messageOf(error) || "Language detection failed.", error);
      })
      .finally(() => {
        clearTimeout(timer);
        job.cancelled = true;
        this.jobs.delete(job);
        this.terminateHandle(job.worker);
        job.worker = null;
      });
  }

  cancel() {
    for (const job of this.jobs) this.stopJob(job, "CANCELLED");
  }

  dispose() {
    this.disposed = true;
    this.cancel();
  }
}
