/**
 * Memory + IndexedDB cache for normalized OCR results.
 * Only result JSON is stored; image bytes are never persisted by this module.
 */
import {
  CACHE_LIMIT,
  MAX_OCR_DIM,
  OCR_CONFIG_VERSION,
  OCR_ENGINE,
  OCR_ENGINE_VERSION,
  OCR_LANGUAGES,
  OCR_PREPROCESS_VERSION,
  OCR_SCHEMA_VERSION,
} from "./constants.js";
import { isValidNormalizedResult } from "./normalize-result.js";
import { languageSetFromCodes, modelFingerprint } from "../host/catalog.js";

export const CACHE_DB_NAME = "dsh-image-text-select";
export const CACHE_STORE_NAME = "ocr-results";
const sharedMemory = new Map();

/**
 * Cache identity includes every input that can alter normalized text or boxes:
 * content hash, schema, engine/version, language set, preprocessing, max input
 * dimension, and OCR configuration.
 */
export function buildCacheKey(parts = {}) {
  const codes = Array.isArray(parts.languages)
    ? parts.languages
    : String(parts.languages ?? OCR_LANGUAGES).split("+").filter(Boolean);
  const languageKey = codes.join("+");
  const derived = languageSetFromCodes(codes);
  const models = Array.isArray(parts.models) && parts.models.length > 0 ? parts.models : derived.models;
  const modelKey = typeof parts.modelFingerprint === "string" && parts.modelFingerprint !== ""
    ? parts.modelFingerprint
    : modelFingerprint(models);
  return [
    `schema=${parts.schemaVersion ?? OCR_SCHEMA_VERSION}`,
    `engine=${parts.engine ?? OCR_ENGINE}@${parts.engineVersion ?? OCR_ENGINE_VERSION}`,
    `lang=${languageKey}`,
    `models=${modelKey}`,
    `preprocess=${parts.preprocessVersion ?? OCR_PREPROCESS_VERSION}`,
    `maxDim=${parts.maxOcrDim ?? MAX_OCR_DIM}`,
    `config=${parts.configVersion ?? OCR_CONFIG_VERSION}`,
    `hash=${parts.hash ?? ""}`,
  ].join("|");
}

function requestAsPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export class ResultCache {
  constructor(options = {}) {
    this.limit = options.limit ?? CACHE_LIMIT;
    this.dbName = options.dbName ?? CACHE_DB_NAME;
    this.storeName = options.storeName ?? CACHE_STORE_NAME;
    this.memory = options.memory ?? sharedMemory;
    this.idbFactory = options.idbFactory ?? (typeof indexedDB !== "undefined" ? indexedDB : null);
    this.dbPromise = null;
  }

  async openDb() {
    if (!this.idbFactory) return null;
    if (this.dbPromise) {
      try {
        return await this.dbPromise;
      } catch {
        return null;
      }
    }
    this.dbPromise = new Promise((resolve, reject) => {
      let request;
      try {
        request = this.idbFactory.open(this.dbName, 1);
      } catch (error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName, { keyPath: "key" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
      request.onblocked = () => reject(new Error("IndexedDB open blocked"));
    });
    try {
      return await this.dbPromise;
    } catch {
      this.dbPromise = null;
      return null;
    }
  }

  remember(key, result) {
    if (this.memory.has(key)) this.memory.delete(key);
    this.memory.set(key, result);
    while (this.memory.size > this.limit) {
      const oldest = this.memory.keys().next().value;
      this.memory.delete(oldest);
    }
  }

  /**
   * Returns a validated normalized result or null. A memory hit is synchronous
   * under the hood but exposed through the same Promise API as IndexedDB.
   */
  async get(key, expectedHash) {
    let result = null;
    let fromMemory = false;
    if (this.memory.has(key)) {
      result = this.memory.get(key);
      fromMemory = true;
    } else {
      try {
        const db = await this.openDb();
        if (!db) return null;
        const transaction = db.transaction(this.storeName, "readonly");
        const record = await requestAsPromise(transaction.objectStore(this.storeName).get(key));
        if (record && record.result) result = record.result;
      } catch {
        return null;
      }
    }
    if (!isValidNormalizedResult(result)) {
      this.memory.delete(key);
      return null;
    }
    if (typeof expectedHash === "string" && result.source.hash !== expectedHash) {
      this.memory.delete(key);
      return null;
    }
    if (fromMemory) {
      // Refresh LRU ordering.
      this.memory.delete(key);
      this.memory.set(key, result);
    } else {
      this.remember(key, result);
    }
    return result;
  }

  /**
   * Store a result. Persistent quota/private-mode failures are swallowed so
   * OCR still succeeds with the in-memory copy.
   */
  async put(key, result) {
    if (!isValidNormalizedResult(result)) return false;
    this.remember(key, result);
    try {
      const db = await this.openDb();
      if (!db) return false;
      const transaction = db.transaction(this.storeName, "readwrite");
      transaction.objectStore(this.storeName).put({
        key,
        result,
        updatedAt: Date.now(),
      });
      await transactionDone(transaction);
      await this.trimPersistent(db);
      return true;
    } catch {
      return false;
    }
  }

  async trimPersistent(db) {
    try {
      const readTx = db.transaction(this.storeName, "readonly");
      const all = await requestAsPromise(readTx.objectStore(this.storeName).getAll());
      if (!Array.isArray(all) || all.length <= this.limit) return;
      all.sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0));
      const remove = all.slice(0, all.length - this.limit);
      const writeTx = db.transaction(this.storeName, "readwrite");
      for (const record of remove) writeTx.objectStore(this.storeName).delete(record.key);
      await transactionDone(writeTx);
    } catch {
      // Best-effort eviction only.
    }
  }

  async delete(key) {
    this.memory.delete(key);
    try {
      const db = await this.openDb();
      if (!db) return;
      const transaction = db.transaction(this.storeName, "readwrite");
      transaction.objectStore(this.storeName).delete(key);
      await transactionDone(transaction);
    } catch {
      // Ignore.
    }
  }

  async clear() {
    this.memory.clear();
    try {
      const db = await this.openDb();
      if (!db) return;
      const transaction = db.transaction(this.storeName, "readwrite");
      transaction.objectStore(this.storeName).clear();
      await transactionDone(transaction);
    } catch {
      // Ignore.
    }
  }
}

/** Shared singleton used by the viewer. */
export const resultCache = new ResultCache();
