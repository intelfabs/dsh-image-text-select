import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transform } from "esbuild";
import { OEM } from "tesseract.js";
import {
  DEFAULT_ACTIVE_LANGUAGES,
  DEFAULT_AUTO_DOWNLOAD_DETECTED,
  DEFAULT_OFFER_MISSING_LANGUAGE_PACKS,
  LANGUAGE_CATALOG,
  LANGUAGE_MODEL_ROUTE,
  computeLanguageSet,
  getLanguageEntry,
  pinnedLanguageSourceUrl,
} from "../../lib/catalog.js";
import { LanguagePackError, LanguagePackManager } from "../../lib/language-pack-manager.js";
import { createLanguageApiHandler, languageModelResponse } from "../../lib/language-routes.js";
import { ASSET_FILES } from "../../lib/asset-manifest.js";
import {
  LanguageSettingsError,
  LanguageSettingsStore,
  defaultLanguageSnapshot,
  normalizeLanguageStatus,
} from "../../src/client/language-settings-store.js";
import {
  DETECTABLE_LANGUAGE_CODES,
  OCR_POOR_CONFIDENCE_THRESHOLD,
  OSD_MIN_SCRIPT_CONFIDENCE,
  isPoorOcrResult,
  languageOfferDecisionKey,
  mapDetectedScript,
  measureOcrQuality,
} from "../../src/client/language-detection.js";
import { OsdDetector, OsdError } from "../../src/client/osd-detector.js";
import { LanguageOfferCenter } from "../../src/client/language-offer-center.js";
import { LANGUAGE_OFFER_HOLD_MS, buildLanguageOfferCopy } from "../../src/client/language-offer-copy.js";
import { LANGUAGE_UI_DICTIONARIES } from "../../src/client/language-ui-copy.js";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fakePayload = Buffer.from("pinned fake multilingual model bytes for offer unit tests");

async function tempDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dsh-its-offer-unit-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function fakeCatalogFor(codes, payload = fakePayload) {
  return LANGUAGE_CATALOG.map((entry) => codes.includes(entry.code)
    ? { ...entry, bytes: payload.length, sha256: sha256(payload) }
    : entry);
}

function responseFor(payload, headers = {}, status = 200) {
  return new Response(payload, {
    status,
    headers: {
      "content-type": "application/gzip",
      "content-length": String(payload.length),
      ...headers,
    },
  });
}

function chunkedResponse(payload, { chunkSize = 128, delayMs = 12 } = {}) {
  let offset = 0;
  return new Response(new ReadableStream({
    async pull(controller) {
      await delay(delayMs);
      if (offset >= payload.length) {
        controller.close();
        return;
      }
      const end = Math.min(payload.length, offset + chunkSize);
      controller.enqueue(new Uint8Array(payload.subarray(offset, end)));
      offset = end;
    },
  }), {
    status: 200,
    headers: { "content-type": "application/gzip", "content-length": String(payload.length) },
  });
}

async function waitForJob(manager, code, { error = false, timeout = 5000 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const status = await manager.getStatus();
    const job = status.jobs[code];
    if (error ? job?.phase === "error" : !job) return { status, job };
    if (Date.now() > deadline) throw new Error(`Timed out waiting for language job ${code}: ${JSON.stringify(job)}`);
    await delay(10);
  }
}

async function waitForProgress(manager, code, timeout = 3000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const status = await manager.getStatus();
    if (status.jobs[code]?.receivedBytes > 0) return status;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for progress on ${code}`);
    await delay(5);
  }
}

function makeApiRequest({ method = "GET", url = "/_dsh-image-text-select/languages/preferences", body, headers = {} } = {}) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const request = Readable.from(chunks);
  request.method = method;
  request.url = url;
  request.headers = {
    host: "127.0.0.1:1234",
    origin: "http://127.0.0.1:1234",
    "content-type": "application/json",
    ...headers,
  };
  return request;
}

function makeApiResponse() {
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    body: "",
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = { ...headers };
      this.headersSent = true;
    },
    end(body) {
      if (body !== undefined) this.body += Buffer.isBuffer(body) ? body.toString("utf8") : String(body);
      this.writableEnded = true;
    },
    json() {
      return this.body === "" ? null : JSON.parse(this.body);
    },
  };
}

async function invokeApi(handler, options) {
  const response = makeApiResponse();
  await handler(makeApiRequest(options), response);
  return { status: response.statusCode, body: response.json(), headers: response.headers };
}

function rawStatus({
  installed = [],
  active = [...DEFAULT_ACTIVE_LANGUAGES],
  activateAfterDownload,
  offerMissingLanguagePacks,
  autoDownloadDetected,
  declinedLanguageOffers,
  jobs = {},
  catalog = fakeCatalogFor(["deu", "jpn", "kor", "rus"]),
} = {}) {
  return {
    schemaVersion: 1,
    catalog: catalog.map((entry) => {
      const isInstalled = entry.bundled || installed.includes(entry.code);
      return {
        code: entry.code,
        installed: isInstalled,
        state: entry.bundled ? "bundled" : isInstalled ? "installed" : "not-installed",
      };
    }),
    active,
    ...(activateAfterDownload === undefined ? {} : { activateAfterDownload }),
    ...(offerMissingLanguagePacks === undefined ? {} : { offerMissingLanguagePacks }),
    ...(autoDownloadDetected === undefined ? {} : { autoDownloadDetected }),
    ...(declinedLanguageOffers === undefined ? {} : { declinedLanguageOffers }),
    jobs,
  };
}

function offerSnapshot({
  installed = [],
  active = [...DEFAULT_ACTIVE_LANGUAGES],
  jobs = {},
  catalog = LANGUAGE_CATALOG,
  ...rest
} = {}) {
  const installedSet = new Set(installed);
  const catalogPresentation = catalog.map((entry) => {
    const isInstalled = entry.bundled || installedSet.has(entry.code);
    return {
      code: entry.code,
      displayName: entry.displayName,
      nativeName: entry.nativeName,
      bundled: entry.bundled,
      installed: isInstalled,
      state: entry.bundled ? "bundled" : isInstalled ? "installed" : "not-installed",
      bytes: entry.bytes,
      sha256: entry.sha256,
      modelVersion: entry.modelVersion,
      sourcePackage: entry.sourcePackage,
      sourcePackageVersion: entry.sourcePackageVersion,
      license: entry.license,
    };
  });
  return {
    schemaVersion: 1,
    loaded: true,
    loading: false,
    loadError: null,
    catalog: catalogPresentation,
    active,
    activateAfterDownload: true,
    offerMissingLanguagePacks: true,
    autoDownloadDetected: false,
    declinedLanguageOffers: [],
    languageSet: computeLanguageSet(catalog, active),
    jobs,
    revision: 1,
    ...rest,
  };
}

function makeOfferStore(snapshot) {
  let current = snapshot;
  const listeners = new Set();
  const calls = [];
  const store = {
    calls,
    handlers: {},
    getSnapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setSnapshot(next) {
      current = next;
      for (const listener of [...listeners]) listener(current);
    },
    acceptOffer(code) {
      calls.push({ method: "acceptOffer", code });
      return typeof store.handlers.acceptOffer === "function"
        ? store.handlers.acceptOffer(code)
        : Promise.resolve(current);
    },
    autoDownload(code) {
      calls.push({ method: "autoDownload", code });
      return typeof store.handlers.autoDownload === "function"
        ? store.handlers.autoDownload(code)
        : Promise.resolve(current);
    },
    declineOffer(code) {
      calls.push({ method: "declineOffer", code });
      return typeof store.handlers.declineOffer === "function"
        ? store.handlers.declineOffer(code)
        : Promise.resolve(current);
    },
  };
  return store;
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

test("new offer preferences default on/off safely, migrate legacy state, and sanitize corrupt fields", async (t) => {
  assert.equal(DEFAULT_OFFER_MISSING_LANGUAGE_PACKS, true);
  assert.equal(DEFAULT_AUTO_DOWNLOAD_DETECTED, false);
  const cacheDir = await tempDir(t);
  const catalog = fakeCatalogFor(["deu", "jpn", "kor", "rus"]);
  const manager = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async () => {
      throw new Error("state tests must not use the network");
    },
  });
  t.after(() => manager.dispose());
  let status = await manager.getStatus();
  assert.equal(status.offerMissingLanguagePacks, true);
  assert.equal(status.autoDownloadDetected, false);
  assert.deepEqual(status.declinedLanguageOffers, []);
  let persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  assert.equal(persisted.offerMissingLanguagePacks, true);
  assert.equal(persisted.autoDownloadDetected, false);
  assert.deepEqual(persisted.declinedLanguageOffers, []);

  const snapshot = defaultLanguageSnapshot(catalog);
  assert.equal(snapshot.offerMissingLanguagePacks, true);
  assert.equal(snapshot.autoDownloadDetected, false);
  assert.deepEqual(snapshot.declinedLanguageOffers, []);

  await manager.setPreferences({
    offerMissingLanguagePacks: false,
    autoDownloadDetected: true,
  });
  await manager.declineLanguageOffer("rus");
  await manager.declineLanguageOffer("jpn");
  await manager.declineLanguageOffer("rus");
  await manager.dispose();

  const restarted = new LanguagePackManager({ cacheDir, catalog });
  t.after(() => restarted.dispose());
  status = await restarted.getStatus();
  assert.equal(status.offerMissingLanguagePacks, false);
  assert.equal(status.autoDownloadDetected, true);
  assert.deepEqual(status.declinedLanguageOffers, ["jpn", "rus"], "catalog order, no duplicates");
  assert.deepEqual(status.active, [...DEFAULT_ACTIVE_LANGUAGES]);

  // Legacy v0.4.2 state missing every new field migrates to Ask, auto-off, [].
  persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  delete persisted.offerMissingLanguagePacks;
  delete persisted.autoDownloadDetected;
  delete persisted.declinedLanguageOffers;
  await writeFile(path.join(cacheDir, "state.json"), JSON.stringify(persisted, null, 2) + "\n");
  const legacy = new LanguagePackManager({ cacheDir, catalog });
  t.after(() => legacy.dispose());
  status = await legacy.getStatus();
  assert.equal(status.offerMissingLanguagePacks, true);
  assert.equal(status.autoDownloadDetected, false);
  assert.deepEqual(status.declinedLanguageOffers, []);
  persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  assert.equal(persisted.offerMissingLanguagePacks, true);
  assert.equal(persisted.autoDownloadDetected, false);
  assert.deepEqual(persisted.declinedLanguageOffers, []);

  // Wrong types and unknown/duplicate declined codes fall back safely.
  await writeFile(path.join(cacheDir, "state.json"), JSON.stringify({
    ...persisted,
    offerMissingLanguagePacks: "false",
    autoDownloadDetected: "true",
    declinedLanguageOffers: ["rus", "eng", "bogus", "jpn", "rus", 7],
  }, null, 2));
  const malformed = new LanguagePackManager({ cacheDir, catalog });
  t.after(() => malformed.dispose());
  status = await malformed.getStatus();
  assert.equal(status.offerMissingLanguagePacks, true, "only explicit boolean false opts out");
  assert.equal(status.autoDownloadDetected, false, "only explicit boolean true opts in");
  assert.deepEqual(status.declinedLanguageOffers, ["jpn", "rus"], "only downloadable catalog codes survive");
  persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  assert.equal(persisted.offerMissingLanguagePacks, true);
  assert.equal(persisted.autoDownloadDetected, false);
  assert.deepEqual(persisted.declinedLanguageOffers, ["jpn", "rus"]);

  await writeFile(path.join(cacheDir, "state.json"), "{corrupt");
  const corrupt = new LanguagePackManager({ cacheDir, catalog });
  t.after(() => corrupt.dispose());
  status = await corrupt.getStatus();
  assert.equal(status.offerMissingLanguagePacks, true);
  assert.equal(status.autoDownloadDetected, false);
  assert.deepEqual(status.declinedLanguageOffers, []);
  assert.ok((await readdir(cacheDir)).some((name) => name.startsWith("state.corrupt-")));
});

test("preferences and decline API are typed, same-origin, and persist without touching packs", async (t) => {
  const cacheDir = await tempDir(t);
  const catalog = fakeCatalogFor(["jpn", "kor", "deu"]);
  const manager = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async () => responseFor(fakePayload),
  });
  t.after(() => manager.dispose());
  const handler = createLanguageApiHandler(manager);

  let result = await invokeApi(handler, { method: "GET", url: "/_dsh-image-text-select/languages/status" });
  assert.equal(result.status, 200);
  assert.equal(result.body.offerMissingLanguagePacks, true);
  assert.equal(result.body.autoDownloadDetected, false);
  assert.deepEqual(result.body.declinedLanguageOffers, []);

  for (const invalid of [
    {},
    { offerMissingLanguagePacks: "false" },
    { autoDownloadDetected: 1 },
    { activateAfterDownload: null },
  ]) {
    result = await invokeApi(handler, { method: "POST", body: invalid });
    assert.equal(result.status, 400, JSON.stringify(invalid));
    assert.equal(result.body.error.code, "INVALID_SETTING");
  }
  let status = await manager.getStatus();
  assert.equal(status.offerMissingLanguagePacks, true);
  assert.equal(status.autoDownloadDetected, false);

  result = await invokeApi(handler, {
    method: "POST",
    body: { offerMissingLanguagePacks: false },
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.offerMissingLanguagePacks, false);
  assert.equal(result.body.autoDownloadDetected, false);
  assert.equal(result.body.activateAfterDownload, true, "partial update preserves other settings");
  result = await invokeApi(handler, {
    method: "POST",
    body: { autoDownloadDetected: true, offerMissingLanguagePacks: true },
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.autoDownloadDetected, true);
  assert.equal(result.body.offerMissingLanguagePacks, true);

  result = await invokeApi(handler, {
    method: "POST",
    url: "/_dsh-image-text-select/languages/decline",
    body: { code: "jpn" },
    headers: { origin: "http://evil.example" },
  });
  assert.equal(result.status, 403);
  result = await invokeApi(handler, {
    method: "POST",
    url: "/_dsh-image-text-select/languages/decline",
    body: { code: "eng" },
  });
  assert.equal(result.status, 400);
  assert.equal(result.body.error.code, "BUNDLED_LANGUAGE");
  result = await invokeApi(handler, {
    method: "POST",
    url: "/_dsh-image-text-select/languages/decline",
    body: { code: "../jpn" },
  });
  assert.equal(result.status, 404);
  result = await invokeApi(handler, {
    method: "POST",
    url: "/_dsh-image-text-select/languages/decline",
    body: { code: "jpn" },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.declinedLanguageOffers, ["jpn"]);
  result = await invokeApi(handler, {
    method: "POST",
    url: "/_dsh-image-text-select/languages/decline",
    body: { code: "jpn" },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.declinedLanguageOffers, ["jpn"], "decline is idempotent");
  const persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  assert.deepEqual(persisted.declinedLanguageOffers, ["jpn"]);
  assert.equal(persisted.install, undefined);
  assert.deepEqual(persisted.active, [...DEFAULT_ACTIVE_LANGUAGES]);
  assert.deepEqual(status.active, [...DEFAULT_ACTIVE_LANGUAGES]);

  result = await invokeApi(handler, {
    method: "POST",
    url: "/_dsh-image-text-select/languages/download",
    body: { code: "jpn", intent: "not-a-mode" },
  });
  assert.equal(result.status, 400);
  assert.equal(result.body.error.code, "INVALID_REQUEST");
});

test("settings store normalizes offer fields and posts typed preference, accept, auto, and decline actions", async () => {
  const defaults = normalizeLanguageStatus(rawStatus());
  assert.equal(defaults.offerMissingLanguagePacks, true);
  assert.equal(defaults.autoDownloadDetected, false);
  assert.deepEqual(defaults.declinedLanguageOffers, []);
  const explicit = normalizeLanguageStatus(rawStatus({
    offerMissingLanguagePacks: false,
    autoDownloadDetected: true,
    declinedLanguageOffers: ["rus", "eng", "bogus", "jpn", "rus"],
  }));
  assert.equal(explicit.offerMissingLanguagePacks, false);
  assert.equal(explicit.autoDownloadDetected, true);
  assert.deepEqual(explicit.declinedLanguageOffers, ["jpn", "rus"]);
  const malformed = normalizeLanguageStatus(rawStatus({
    offerMissingLanguagePacks: "false",
    autoDownloadDetected: "true",
    declinedLanguageOffers: "jpn",
  }));
  assert.equal(malformed.offerMissingLanguagePacks, true);
  assert.equal(malformed.autoDownloadDetected, false);
  assert.deepEqual(malformed.declinedLanguageOffers, []);

  let server = rawStatus({
    offerMissingLanguagePacks: true,
    autoDownloadDetected: false,
    declinedLanguageOffers: [],
  });
  const posts = [];
  const api = {
    async getStatus() {
      return server;
    },
    async post(action, body) {
      posts.push({ action, body });
      if (action === "preferences") {
        server = { ...server, ...body };
      } else if (action === "decline") {
        server = { ...server, declinedLanguageOffers: [body.code] };
      }
      return server;
    },
  };
  const store = new LanguageSettingsStore({ api, catalog: fakeCatalogFor(["jpn", "kor", "rus", "deu"]), pollIntervalMs: 20 });
  try {
    await store.ensureLoaded();
    await store.setOfferMissingLanguagePacks(false);
    assert.deepEqual(posts.at(-1), {
      action: "preferences",
      body: { offerMissingLanguagePacks: false },
    });
    assert.equal(store.getSnapshot().offerMissingLanguagePacks, false);
    await store.setAutoDownloadDetected(true);
    assert.deepEqual(posts.at(-1), {
      action: "preferences",
      body: { autoDownloadDetected: true },
    });
    await store.setActivateAfterDownload(false);
    assert.deepEqual(posts.at(-1), {
      action: "preferences",
      body: { activateAfterDownload: false },
    });
    const beforeInvalid = posts.length;
    await assert.rejects(() => store.setOfferMissingLanguagePacks("false"), { code: "INVALID_SETTING" });
    await assert.rejects(() => store.setAutoDownloadDetected(1), { code: "INVALID_SETTING" });
    await assert.rejects(() => store.setPreferences({}), { code: "INVALID_SETTING" });
    assert.equal(posts.length, beforeInvalid, "invalid local preferences are never posted");

    await store.acceptOffer("jpn");
    assert.deepEqual(posts.at(-1), {
      action: "download",
      body: { code: "jpn", intent: "offer" },
    });
    await store.autoDownload("kor");
    assert.deepEqual(posts.at(-1), {
      action: "download",
      body: { code: "kor", intent: "auto" },
    });
    await store.download("deu");
    assert.deepEqual(posts.at(-1), {
      action: "download",
      body: { code: "deu" },
    }, "manual download keeps its original request and activation behavior");
    await store.declineOffer("rus");
    assert.deepEqual(posts.at(-1), {
      action: "decline",
      body: { code: "rus" },
    });
    assert.deepEqual(store.getSnapshot().declinedLanguageOffers, ["rus"]);

    const beforeCodeErrors = posts.length;
    await assert.rejects(() => store.acceptOffer("eng"), { code: "BUNDLED_LANGUAGE" });
    await assert.rejects(() => store.declineOffer("not_a_code"), { code: "UNKNOWN_LANGUAGE" });
    await assert.rejects(() => store.autoDownload(""), { code: "UNKNOWN_LANGUAGE" });
    assert.equal(posts.length, beforeCodeErrors, "invalid local codes are never posted");
  } finally {
    store.dispose();
  }
});

test("script mapping is conservative and confidence-gated", () => {
  assert.deepEqual([...DETECTABLE_LANGUAGE_CODES], ["jpn", "kor", "rus"]);
  assert.equal(OSD_MIN_SCRIPT_CONFIDENCE, 0.5);
  assert.equal(mapDetectedScript({ script: "Japanese", script_confidence: 3.4 }), "jpn");
  assert.equal(mapDetectedScript({ script: "Korean", script_confidence: 0.75 }), "kor");
  assert.equal(mapDetectedScript({ script: "Cyrillic", script_confidence: 2.2 }), "rus");
  assert.equal(mapDetectedScript({ script: "Hangul", script_confidence: 1 }), "kor");
  assert.equal(mapDetectedScript({ script: "kana", script_confidence: 1 }), "jpn");
  assert.equal(mapDetectedScript({ script: "Hiragana", script_confidence: 1 }), "jpn");
  assert.equal(mapDetectedScript({ script: "Katakana", script_confidence: 1 }), "jpn");
  assert.equal(mapDetectedScript({ script: "Korean", script_confidence: 0.5 }), "kor", "inclusive threshold");
  assert.equal(mapDetectedScript({ script: "Korean", script_confidence: 0.499 }), null);
  assert.equal(mapDetectedScript({ script: "Japanese", script_confidence: 0.1 }, { minConfidence: 0.05 }), "jpn");
  for (const result of [
    null,
    undefined,
    {},
    { script: null, script_confidence: 10 },
    { script: "Japanese", script_confidence: null },
    { script: "Korean", script_confidence: Number.NaN },
    { script: "Han", script_confidence: 50 },
    { script: "Latin", script_confidence: 50 },
    { script: "Greek", script_confidence: 50 },
  ]) {
    assert.equal(mapDetectedScript(result), null, JSON.stringify(result));
  }
});

test("poor-OCR gate skips clean and empty passes but triggers low-confidence text", () => {
  const result = (...confs) => ({ tokens: confs.map((confidence) => ({ confidence })) });
  assert.equal(isPoorOcrResult(result(96, 95, 94)), false);
  assert.equal(isPoorOcrResult(result(83, 80)), false);
  assert.equal(isPoorOcrResult(result(52, 20, 70)), true);
  assert.equal(isPoorOcrResult(result(20)), true);
  assert.equal(isPoorOcrResult(result()), false, "empty/no-text pass stays silent and pays no OSD cost");
  assert.equal(isPoorOcrResult(null), false);
  assert.equal(isPoorOcrResult(result(69)), true);
  assert.equal(isPoorOcrResult(result(70)), false);
  assert.equal(isPoorOcrResult({ tokens: [{ confidence: "bad" }] }), true, "missing confidence counts as zero");
  assert.equal(OCR_POOR_CONFIDENCE_THRESHOLD, 70);
  const summary = measureOcrQuality(result(90, 40, 50));
  assert.equal(summary.tokenCount, 3);
  assert.equal(Math.round(summary.meanConfidence), 60);
  assert.equal(Math.round(summary.lowConfidenceRatio * 100), 67);
});

test("OSD detector uses a short-lived Legacy worker and terminates on success, failure, timeout, and cancel", async () => {
  const assetBase = "http://127.0.0.1:4321/_dsh-image-text-select/assets/";
  let mode = "success";
  let created = [];
  let terminated = [];
  const createWorkerImpl = async (languages, oem, options) => {
    const worker = {
      languages,
      oem,
      options,
      detectCalls: 0,
      async detect() {
        this.detectCalls += 1;
        if (mode === "reject") throw new Error("simulated OSD failure");
        if (mode === "hang") return new Promise(() => {});
        return { data: { script: "Japanese", script_confidence: 3.2, orientation_degrees: 0 } };
      },
      async terminate() {
        terminated.push(languages);
      },
    };
    created.push(worker);
    return worker;
  };
  const detector = new OsdDetector({ assetBase, createWorkerImpl, timeoutMs: 5_000 });
  const data = await detector.detect(new Blob(["prepared-png"]));
  assert.equal(data.script, "Japanese");
  assert.equal(created.length, 1);
  assert.equal(created[0].languages, "osd");
  assert.equal(created[0].oem, OEM.TESSERACT_ONLY);
  assert.equal(created[0].options.workerPath, assetBase + "runtime/worker.min.js");
  assert.equal(created[0].options.corePath, assetBase + "runtime/");
  assert.equal(created[0].options.langPath, assetBase + "lang/");
  assert.equal(created[0].options.gzip, true);
  assert.equal(created[0].options.cacheMethod, "none");
  assert.equal(created[0].options.workerBlobURL, false);
  assert.equal(created[0].detectCalls, 1);
  assert.equal(terminated.length, 1);
  assert.equal(detector.jobs.size, 0);

  mode = "reject";
  await assert.rejects(() => detector.detect(new Blob(["x"])), (error) =>
    error instanceof OsdError && error.code === "FAILED");
  assert.equal(terminated.length, 2, "failed worker is terminated");
  assert.equal(detector.jobs.size, 0);

  mode = "hang";
  const timed = new OsdDetector({ assetBase, createWorkerImpl, timeoutMs: 25 });
  await assert.rejects(() => timed.detect(new Blob(["x"])), (error) =>
    error instanceof OsdError && error.code === "TIMEOUT");
  assert.equal(terminated.length, 3, "timed-out worker is terminated");
  assert.equal(timed.jobs.size, 0);

  const cancellable = new OsdDetector({ assetBase, createWorkerImpl, timeoutMs: 5_000 });
  const pending = cancellable.detect(new Blob(["x"]));
  while (created.length < 4) await delay(1);
  cancellable.cancel();
  await assert.rejects(() => pending, (error) =>
    error instanceof OsdError && error.code === "CANCELLED");
  assert.equal(terminated.length, 4, "cancelled worker is terminated");
  assert.equal(cancellable.jobs.size, 0);
  cancellable.dispose();
  await assert.rejects(() => cancellable.detect(new Blob(["x"])), (error) =>
    error instanceof OsdError && error.code === "CANCELLED");
});

test("offer center enforces eligibility, dedupe, suppression, one-at-a-time display, and opt-out withdrawal", async () => {
  const freshDiagnostics = () => ({
    offersShown: 0,
    offersAccepted: 0,
    offersDeclined: 0,
    offersSnoozed: 0,
    autoDownloadsStarted: 0,
    offerErrors: 0,
  });
  const mainDiagnostics = freshDiagnostics();
  const store = makeOfferStore(offerSnapshot({
    installed: ["deu"],
    jobs: { kor: { code: "kor", phase: "downloading", percent: 10 } },
    declinedLanguageOffers: ["rus"],
  }));
  const center = new LanguageOfferCenter({ store, diagnostics: mainDiagnostics });
  const seen = [];
  center.subscribe((offer) => seen.push(offer ? `${offer.id}:${offer.code}` : null));

  // Bundled, installed-inactive, active, downloading, and declined codes are never offered.
  for (const code of ["eng", "deu", "jpn", "kor", "rus"]) {
    if (code === "jpn") continue;
    assert.equal(center.handleCandidate({
      code,
      hash: "img-" + code,
      languageFingerprint: "fp1",
    }), "ineligible", code);
  }
  assert.equal(center.getSnapshot(), null);
  assert.equal(center.handleCandidate({
    code: "jpn",
    hash: "img-jpn-a",
    languageFingerprint: "fp1",
  }), "shown");
  assert.equal(center.getSnapshot().code, "jpn");
  assert.equal(center.getSnapshot().bytes, getLanguageEntry("jpn").bytes);
  assert.equal(mainDiagnostics.offersShown, 1);
  assert.deepEqual(seen, ["1:jpn"]);

  // Same code from another image coalesces into the visible offer; another code defers.
  assert.equal(center.handleCandidate({
    code: "jpn",
    hash: "img-jpn-b",
    languageFingerprint: "fp1",
  }), "coalesced");
  assert.equal(center.current.keys.size, 2);
  assert.equal(center.getSnapshot().code, "jpn", "only one offer is visible");

  // At most one visible offer: a different code waits until the first closes.
  const nextStore = makeOfferStore(offerSnapshot({ installed: ["deu"] }));
  const secondDiagnostics = freshDiagnostics();
  const second = new LanguageOfferCenter({ store: nextStore, diagnostics: secondDiagnostics });
  second.handleCandidate({ code: "jpn", hash: "h1", languageFingerprint: "fp" });
  assert.equal(second.handleCandidate({ code: "kor", hash: "h2", languageFingerprint: "fp" }), "queued");
  assert.equal(second.getSnapshot().code, "jpn");
  const jpnId = second.getSnapshot().id;
  assert.equal(second.notNow(jpnId), true);
  assert.equal(second.getSnapshot().code, "kor", "deferred offer is shown after the first closes");
  assert.equal(nextStore.calls.length, 0, "Not now never downloads");
  assert.equal(secondDiagnostics.offersSnoozed, 1);
  assert.equal(secondDiagnostics.offersShown, 2);
  assert.equal(second.handleCandidate({ code: "jpn", hash: "h3", languageFingerprint: "fp" }), "ineligible", "Not now snoozes the code for the session");
  assert.equal(nextStore.calls.length, 0);

  // Opt-out withdraws a showing offer and queued candidates immediately; re-enabling allows a new session-like center.
  const optStore = makeOfferStore(offerSnapshot());
  const optDiagnostics = freshDiagnostics();
  const optCenter = new LanguageOfferCenter({ store: optStore, diagnostics: optDiagnostics });
  optCenter.handleCandidate({ code: "jpn", hash: "hopt", languageFingerprint: "fp" });
  assert.equal(optCenter.getSnapshot().code, "jpn");
  assert.equal(optCenter.handleCandidate({ code: "kor", hash: "hopt-kor", languageFingerprint: "fp" }), "queued");
  optStore.setSnapshot(offerSnapshot({ offerMissingLanguagePacks: false }));
  assert.equal(optCenter.getSnapshot(), null);
  assert.equal(optCenter.shouldDetect(), false);
  assert.equal(optCenter.handleCandidate({ code: "kor", hash: "hopt2", languageFingerprint: "fp" }), "disabled");
  assert.equal(optStore.calls.length, 0);
  assert.equal(optDiagnostics.offersShown, 1);

  // Dedupe key includes image hash, active-language fingerprint, and code; timeout only suppresses that key.
  const timeoutStore = makeOfferStore(offerSnapshot());
  const timeoutCenter = new LanguageOfferCenter({ store: timeoutStore });
  timeoutCenter.handleCandidate({ code: "jpn", hash: "same", languageFingerprint: "fp1" });
  const firstId = timeoutCenter.getSnapshot().id;
  assert.equal(timeoutCenter.timeout(firstId), true);
  assert.equal(timeoutCenter.getSnapshot(), null);
  assert.equal(timeoutCenter.handleCandidate({ code: "jpn", hash: "same", languageFingerprint: "fp1" }), "decided");
  assert.equal(timeoutCenter.handleCandidate({ code: "jpn", hash: "same", languageFingerprint: "fp2" }), "shown");
  assert.notEqual(
    languageOfferDecisionKey({ hash: "same", languageFingerprint: "fp1", code: "jpn" }),
    languageOfferDecisionKey({ hash: "same", languageFingerprint: "fp2", code: "jpn" }),
  );
  assert.equal(languageOfferDecisionKey({ hash: "", languageFingerprint: "fp", code: "jpn" }), "");

  // Snapshot installing the current origin withdraws it without an action or download.
  timeoutStore.setSnapshot(offerSnapshot({ installed: ["jpn"], active: ["eng", "chi_sim", "jpn"] }));
  assert.equal(timeoutCenter.getSnapshot(), null);
  assert.equal(timeoutStore.calls.length, 0);

  center.dispose();
  second.dispose();
  optCenter.dispose();
  timeoutCenter.dispose();
  await flushMicrotasks();
});

test("accept is one-shot, dismisses immediately, never falls back to manual download, and failure does not loop", async () => {
  const diagnostics = { offersShown: 0, offersAccepted: 0, offersDeclined: 0, offersSnoozed: 0, autoDownloadsStarted: 0, offerErrors: 0 };
  const store = makeOfferStore(offerSnapshot());
  let rejectAccept = false;
  store.handlers.acceptOffer = async () => {
    if (rejectAccept) {
      const error = new LanguageSettingsError("HOST_UNREACHABLE", "Language service unavailable.");
      throw error;
    }
    return store.getSnapshot();
  };
  const center = new LanguageOfferCenter({ store, diagnostics });
  assert.equal(center.handleCandidate({ code: "jpn", hash: "ha", languageFingerprint: "fp" }), "shown");
  const id = center.getSnapshot().id;
  assert.equal(center.accept(id), true);
  assert.equal(center.getSnapshot(), null, "pop-out is dismissed before the request settles");
  await flushMicrotasks();
  assert.deepEqual(store.calls, [{ method: "acceptOffer", code: "jpn" }]);
  assert.equal(diagnostics.offersAccepted, 1);
  assert.equal(diagnostics.offersShown, 1);
  assert.equal(center.handleCandidate({ code: "jpn", hash: "hb", languageFingerprint: "fp" }), "ineligible");
  assert.equal(center.accept(id), false, "stale action ids are ignored");

  rejectAccept = true;
  const failStore = makeOfferStore(offerSnapshot());
  failStore.handlers.acceptOffer = async () => {
    throw new LanguageSettingsError("HOST_UNREACHABLE", "Language service unavailable.");
  };
  const failCenter = new LanguageOfferCenter({ store: failStore, diagnostics });
  failCenter.handleCandidate({ code: "kor", hash: "hc", languageFingerprint: "fp" });
  failCenter.accept(failCenter.getSnapshot().id);
  await flushMicrotasks();
  assert.equal(diagnostics.offerErrors, 1);
  assert.equal(failCenter.getSnapshot(), null);
  assert.equal(failCenter.handleCandidate({ code: "kor", hash: "hd", languageFingerprint: "fp" }), "ineligible");
  assert.deepEqual(failStore.calls.map((call) => call.method), ["acceptOffer"], "failure never starts another offer or auto download");
  center.dispose();
  failCenter.dispose();
});

test("Don't ask again persists via the host action, suppresses the code, and new sessions see the host decline", async () => {
  const diagnostics = { offersShown: 0, offersAccepted: 0, offersDeclined: 0, offersSnoozed: 0, autoDownloadsStarted: 0, offerErrors: 0 };
  const store = makeOfferStore(offerSnapshot());
  store.handlers.declineOffer = async (code) => {
    store.setSnapshot(offerSnapshot({ declinedLanguageOffers: [code] }));
    return store.getSnapshot();
  };
  const center = new LanguageOfferCenter({ store, diagnostics });
  center.handleCandidate({ code: "jpn", hash: "hd1", languageFingerprint: "fp" });
  const id = center.getSnapshot().id;
  assert.equal(center.decline(id), true);
  assert.equal(center.getSnapshot(), null);
  await flushMicrotasks();
  assert.deepEqual(store.calls, [{ method: "declineOffer", code: "jpn" }]);
  assert.equal(diagnostics.offersDeclined, 1);
  assert.equal(center.handleCandidate({ code: "jpn", hash: "hd2", languageFingerprint: "fp2" }), "ineligible");
  const persistedStore = makeOfferStore(offerSnapshot({ declinedLanguageOffers: ["jpn"] }));
  const laterSession = new LanguageOfferCenter({ store: persistedStore });
  assert.equal(laterSession.handleCandidate({ code: "jpn", hash: "hd3", languageFingerprint: "fp3" }), "ineligible");
  assert.equal(laterSession.getSnapshot(), null);
  center.dispose();
  laterSession.dispose();
});

test("auto mode downloads silently only when offers and auto are both enabled, and declined codes stay blocked", async () => {
  const diagnostics = { offersShown: 0, offersAccepted: 0, offersDeclined: 0, offersSnoozed: 0, autoDownloadsStarted: 0, offerErrors: 0 };
  const store = makeOfferStore(offerSnapshot({
    offerMissingLanguagePacks: false,
    autoDownloadDetected: true,
  }));
  const center = new LanguageOfferCenter({ store, diagnostics });
  assert.equal(center.effectiveAuto(), false, "auto tick is meaningless while offers are off");
  assert.equal(center.shouldDetect(), false);
  assert.equal(center.handleCandidate({ code: "jpn", hash: "h1", languageFingerprint: "fp" }), "disabled");
  assert.equal(store.calls.length, 0);

  store.setSnapshot(offerSnapshot({ offerMissingLanguagePacks: true, autoDownloadDetected: true }));
  assert.equal(center.effectiveAuto(), true);
  assert.equal(center.handleCandidate({ code: "jpn", hash: "h2", languageFingerprint: "fp" }), "auto");
  assert.equal(center.getSnapshot(), null, "auto mode never shows a pop-out");
  assert.deepEqual(store.calls, [{ method: "autoDownload", code: "jpn" }]);
  assert.equal(diagnostics.autoDownloadsStarted, 1);
  assert.equal(center.handleCandidate({ code: "jpn", hash: "h3", languageFingerprint: "fp" }), "ineligible", "no duplicate auto request");
  assert.equal(store.calls.length, 1);
  assert.equal(center.handleCandidate({ code: "kor", hash: "h4", languageFingerprint: "fp" }), "auto");
  assert.deepEqual(store.calls.map((call) => call.code), ["jpn", "kor"]);

  // Declined codes are filtered by the persisted snapshot before auto mode is considered.
  store.setSnapshot(offerSnapshot({
    offerMissingLanguagePacks: true,
    autoDownloadDetected: true,
    declinedLanguageOffers: ["rus"],
  }));
  assert.equal(center.handleCandidate({ code: "rus", hash: "h5", languageFingerprint: "fp" }), "ineligible");

  // An auto start rejection never falls back to a pop-out or loops.
  const failStore = makeOfferStore(offerSnapshot({ autoDownloadDetected: true }));
  failStore.handlers.autoDownload = async () => {
    throw new LanguageSettingsError("AUTO_DOWNLOAD_DISABLED", "Automatic language-pack downloads are disabled.");
  };
  const failCenter = new LanguageOfferCenter({ store: failStore, diagnostics });
  assert.equal(failCenter.handleCandidate({ code: "kor", hash: "h6", languageFingerprint: "fp" }), "auto");
  await flushMicrotasks();
  assert.equal(failCenter.getSnapshot(), null);
  assert.equal(diagnostics.offerErrors, 1);
  assert.equal(failCenter.handleCandidate({ code: "kor", hash: "h7", languageFingerprint: "fp" }), "ineligible");
  assert.deepEqual(failStore.calls.map((call) => call.method), ["autoDownload"]);
  center.dispose();
  failCenter.dispose();
});

test("offer copy exists in English and Simplified Chinese with guess, activation, size, and per-language actions", () => {
  assert.equal(LANGUAGE_OFFER_HOLD_MS >= 12_000 && LANGUAGE_OFFER_HOLD_MS <= 15_000, true);
  assert.deepEqual(Object.keys(LANGUAGE_UI_DICTIONARIES.en).sort(), Object.keys(LANGUAGE_UI_DICTIONARIES.zh).sort());
  const japanese = { code: "jpn", displayName: "Japanese", bytes: 2030256 };
  const enT = (key, params) => {
    let text = LANGUAGE_UI_DICTIONARIES.en[key] ?? key;
    if (params) for (const [name, value] of Object.entries(params)) text = text.replaceAll(`{${name}}`, String(value));
    return text;
  };
  const zhT = (key, params) => {
    let text = LANGUAGE_UI_DICTIONARIES.zh[key] ?? key;
    if (params) for (const [name, value] of Object.entries(params)) text = text.replaceAll(`{${name}}`, String(value));
    return text;
  };
  const en = buildLanguageOfferCopy(japanese, enT);
  assert.match(en.text, /automatic guess/i);
  assert.match(en.text, /add Japanese to OCR/i);
  assert.match(en.text, /1\.9 MB/);
  assert.equal(en.accept, "Download & activate");
  assert.equal(en.notNow, "Not now");
  assert.equal(en.decline, "Don't ask again for Japanese");
  const zh = buildLanguageOfferCopy(japanese, zhT);
  assert.match(zh.text, /自动判断，仅供参考/);
  assert.match(zh.text, /把日语加入 OCR/);
  assert.match(zh.text, /1\.9 MB/);
  assert.equal(zh.accept, "下载并启用");
  assert.equal(zh.notNow, "暂不");
  assert.equal(zh.decline, "不再询问日语");
  assert.match(LANGUAGE_UI_DICTIONARIES.en.offerMissingLanguagePacks, /Offer to download missing OCR language packs when detected/);
  assert.match(LANGUAGE_UI_DICTIONARIES.en.autoDownloadDetected, /Download and activate automatically without asking/);
  for (const entry of LANGUAGE_CATALOG) {
    assert.equal(typeof LANGUAGE_UI_DICTIONARIES.en[`offerLanguage_${entry.code}`], "string");
    assert.equal(typeof LANGUAGE_UI_DICTIONARIES.zh[`offerLanguage_${entry.code}`], "string");
  }
});

test("management UI renders both new checkboxes with default-on Ask, auto off, disabled auto when Ask is off, and both locales", async () => {
  const uiSource = await readFile(new URL("../../src/client/language-settings-ui.js", import.meta.url), "utf8");
  const transformed = await transform(uiSource, { loader: "jsx", format: "esm", jsx: "transform" });
  const asModuleUrl = (relative) => pathToFileURL(
    path.resolve(new URL(relative, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
  ).href;
  const moduleCode = transformed.code
    .replaceAll('from "react"', `from "${pathToFileURL(path.resolve("node_modules/react/index.js")).href}"`)
    .replaceAll('from "./management-styles.js"', `from "${asModuleUrl("../../src/client/management-styles.js")}"`)
    .replaceAll('from "./language-ui-copy.js"', `from "${asModuleUrl("../../src/client/language-ui-copy.js")}"`);
  const { LanguageSettingsPanel } = await import(`data:text/javascript;base64,${Buffer.from(moduleCode).toString("base64")}`);
  const snapshot = { ...defaultLanguageSnapshot(fakeCatalogFor(["jpn", "kor", "rus"])), loaded: true, loading: false };
  const storeFor = (value) => ({
    subscribe: () => () => {},
    getSnapshot: () => value,
    ensureLoaded: async () => value,
  });
  const translate = (dictionary) => (key) => dictionary[key] ?? key;
  const tag = (html, attr) => new RegExp(`<input[^>]*${attr}="true"[^>]*>`).exec(html)?.[0] ?? "";

  const defaultHtml = renderToStaticMarkup(React.createElement(LanguageSettingsPanel, {
    store: storeFor(snapshot),
    t: translate(LANGUAGE_UI_DICTIONARIES.en),
  }));
  const askInput = tag(defaultHtml, "data-its-offer-missing-packs");
  const autoInput = tag(defaultHtml, "data-its-auto-download-detected");
  assert.ok(askInput.includes('type="checkbox"'));
  assert.ok(askInput.includes('checked=""'), "fresh install defaults Ask/offers ON");
  assert.ok(autoInput.includes('type="checkbox"'));
  assert.equal(autoInput.includes("checked"), false, "fresh install defaults silent auto OFF");
  assert.equal(/disabled=""/.test(autoInput), false, "auto tick is enabled while offers are enabled");
  assert.ok(defaultHtml.includes("Offer to download missing OCR language packs when detected"));
  assert.ok(defaultHtml.includes("Download and activate automatically without asking"));
  assert.doesNotMatch(defaultHtml, /data-its-overlay|data-document-zoom-frame/);

  const optOutHtml = renderToStaticMarkup(React.createElement(LanguageSettingsPanel, {
    store: storeFor({ ...snapshot, offerMissingLanguagePacks: false, autoDownloadDetected: true }),
    t: translate(LANGUAGE_UI_DICTIONARIES.en),
  }));
  const optOutAsk = tag(optOutHtml, "data-its-offer-missing-packs");
  const optOutAuto = tag(optOutHtml, "data-its-auto-download-detected");
  assert.equal(optOutAsk.includes("checked"), false, "opt-out renders unchecked");
  assert.ok(optOutAuto.includes("disabled"), "auto tick is disabled when offers are off");
  assert.ok(optOutAuto.includes("checked"), "stored auto choice remains visible while meaningless");

  const zhHtml = renderToStaticMarkup(React.createElement(LanguageSettingsPanel, {
    store: storeFor(snapshot),
    t: translate(LANGUAGE_UI_DICTIONARIES.zh),
  }));
  assert.ok(tag(zhHtml, "data-its-offer-missing-packs").includes('checked=""'));
  assert.equal(tag(zhHtml, "data-its-auto-download-detected").includes("checked"), false);
  assert.ok(zhHtml.includes("检测到缺失的 OCR 语言包时提示下载"));
  assert.ok(zhHtml.includes("无需询问，自动下载并启用"));
});

test("offer acceptance activates one-shot even with manual activation off; failures and cancellation never activate", async (t) => {
  const catalog = fakeCatalogFor(["jpn", "fra", "kor", "rus"]);
  const cacheDir = await tempDir(t);
  let calls = 0;
  const manager = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async () => {
      calls += 1;
      return responseFor(fakePayload);
    },
  });
  t.after(() => manager.dispose());
  await manager.setPreferences({
    activateAfterDownload: false,
    offerMissingLanguagePacks: true,
    autoDownloadDetected: false,
  });
  await manager.startDownload("jpn", { intent: "offer" });
  let status = (await waitForJob(manager, "jpn")).status;
  assert.equal(calls, 1);
  assert.equal(status.catalog.find((entry) => entry.code === "jpn").installed, true);
  assert.deepEqual(status.active, ["eng", "chi_sim", "jpn"], "offer intent activates despite manual activation off");
  assert.equal(status.activateAfterDownload, false, "manual activation preference is preserved");
  assert.equal(status.offerMissingLanguagePacks, true);
  assert.deepEqual(status.declinedLanguageOffers, []);

  // Manual download with the same preference stays inactive; an explicit offer accept activates it without network.
  await manager.setActive(["eng", "chi_sim"]);
  await manager.startDownload("fra");
  status = (await waitForJob(manager, "fra")).status;
  assert.equal(calls, 2);
  assert.deepEqual(status.active, ["eng", "chi_sim"], "manual download honors activateAfterDownload=false");
  const acceptedInstalled = await manager.startDownload("fra", { intent: "offer" });
  assert.equal(acceptedInstalled.statusCode, 200);
  assert.equal(calls, 2, "already-installed explicit accept activates without another download");
  assert.deepEqual(acceptedInstalled.status.active, ["eng", "chi_sim", "fra"]);

  // Failed offer acceptance leaves install/active unchanged.
  const failDir = await tempDir(t);
  const failManager = new LanguagePackManager({
    cacheDir: failDir,
    catalog,
    fetchImpl: async () => new Response("outage", { status: 503, headers: { "content-type": "text/plain" } }),
  });
  t.after(() => failManager.dispose());
  await failManager.startDownload("kor", { intent: "offer" });
  const failed = await waitForJob(failManager, "kor", { error: true });
  assert.equal(failed.job.error.code, "HTTP_ERROR");
  assert.equal(failed.status.catalog.find((entry) => entry.code === "kor").installed, false);
  assert.deepEqual(failed.status.active, [...DEFAULT_ACTIVE_LANGUAGES]);
  assert.equal(existsSync(path.join(failDir, "packs", "kor")), false);

  // Cancelled offer acceptance leaves install/active unchanged.
  const cancelDir = await tempDir(t);
  let succeed = false;
  const cancelManager = new LanguagePackManager({
    cacheDir: cancelDir,
    catalog,
    fetchImpl: async () => {
      if (succeed) return responseFor(fakePayload);
      return chunkedResponse(fakePayload, { chunkSize: 8, delayMs: 40 });
    },
  });
  t.after(() => cancelManager.dispose());
  await cancelManager.startDownload("rus", { intent: "offer" });
  await waitForProgress(cancelManager, "rus");
  status = await cancelManager.cancelDownload("rus");
  assert.equal(status.jobs.rus, undefined);
  assert.equal(status.catalog.find((entry) => entry.code === "rus").installed, false);
  assert.deepEqual(status.active, [...DEFAULT_ACTIVE_LANGUAGES]);
  assert.deepEqual(await readdir(path.join(cancelDir, "tmp")), []);
  assert.equal(existsSync(path.join(cancelDir, "packs", "rus")), false);
  succeed = true;
  await cancelManager.startDownload("rus", { intent: "offer" });
  status = (await waitForJob(cancelManager, "rus")).status;
  assert.deepEqual(status.active, [...DEFAULT_ACTIVE_LANGUAGES, "rus"]);
});

test("auto download requires both opt-ins, respects declines, and unchecking cancels only in-flight auto jobs", async (t) => {
  const payload = Buffer.alloc(8192, 0x63);
  const catalog = fakeCatalogFor(["jpn", "kor", "rus", "fra"], payload);
  const cacheDir = await tempDir(t);
  let networkCalls = 0;
  const manager = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async () => {
      networkCalls += 1;
      return chunkedResponse(payload, { chunkSize: 128, delayMs: 20 });
    },
  });
  t.after(() => manager.dispose());

  await assert.rejects(() => manager.startDownload("jpn", { intent: "auto" }), { code: "AUTO_DOWNLOAD_DISABLED" });
  await manager.setPreferences({ autoDownloadDetected: true, offerMissingLanguagePacks: false });
  await assert.rejects(() => manager.startDownload("jpn", { intent: "auto" }), { code: "AUTO_DOWNLOAD_DISABLED" });
  await manager.setPreferences({ offerMissingLanguagePacks: true, autoDownloadDetected: true });
  await manager.declineLanguageOffer("jpn");
  await assert.rejects(() => manager.startDownload("jpn", { intent: "auto" }), { code: "OFFER_DECLINED" });
  assert.equal(networkCalls, 0, "disabled/declined auto requests never touch the network");

  // Auto commits installation + activation together.
  await manager.startDownload("kor", { intent: "auto" });
  let status = (await waitForJob(manager, "kor")).status;
  assert.equal(status.catalog.find((entry) => entry.code === "kor").installed, true);
  assert.deepEqual(status.active, ["eng", "chi_sim", "kor"]);
  assert.equal(networkCalls, 1);
  const persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  assert.deepEqual(persisted.declinedLanguageOffers, ["jpn"]);
  assert.equal(persisted.autoDownloadDetected, true);

  // Unchecking the auto tick cancels an in-flight auto job without activating anything.
  await manager.setActive(["eng", "chi_sim"]);
  await manager.startDownload("rus", { intent: "auto" });
  await waitForProgress(manager, "rus");
  status = await manager.setPreferences({ autoDownloadDetected: false });
  assert.equal(status.jobs.rus, undefined, "auto job was cancelled when its tick was unchecked");
  assert.equal(status.catalog.find((entry) => entry.code === "rus").installed, false);
  assert.deepEqual(status.active, ["eng", "chi_sim"]);
  assert.equal(existsSync(path.join(cacheDir, "packs", "rus")), false);
  assert.deepEqual(await readdir(path.join(cacheDir, "tmp")), []);

  // Unchecking the Ask/offers tick also cancels an in-flight auto job.
  await manager.setPreferences({ offerMissingLanguagePacks: true, autoDownloadDetected: true });
  await manager.startDownload("rus", { intent: "auto" });
  await waitForProgress(manager, "rus");
  status = await manager.setPreferences({ offerMissingLanguagePacks: false });
  assert.equal(status.jobs.rus, undefined);
  assert.equal(status.catalog.find((entry) => entry.code === "rus").installed, false);
  assert.deepEqual(status.active, ["eng", "chi_sim"]);

  // A manual job is unaffected by unchecking offers/auto while it is in flight.
  await manager.setPreferences({
    offerMissingLanguagePacks: true,
    autoDownloadDetected: false,
    activateAfterDownload: true,
  });
  await manager.startDownload("fra");
  await waitForProgress(manager, "fra");
  status = await manager.setPreferences({ offerMissingLanguagePacks: false });
  assert.ok(status.jobs.fra, "manual transfer keeps running after opt-out");
  status = (await waitForJob(manager, "fra")).status;
  assert.equal(status.catalog.find((entry) => entry.code === "fra").installed, true);
  assert.deepEqual(status.active, ["eng", "chi_sim", "fra"]);
  assert.equal(status.offerMissingLanguagePacks, false);
});

test("declined codes survive manual install, activation, removal, and manager restart", async (t) => {
  const cacheDir = await tempDir(t);
  const catalog = fakeCatalogFor(["jpn"]);
  let manager = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async () => responseFor(fakePayload),
  });
  t.after(() => manager.dispose());
  await manager.declineLanguageOffer("jpn");
  await manager.startDownload("jpn");
  let status = (await waitForJob(manager, "jpn")).status;
  assert.equal(status.catalog.find((entry) => entry.code === "jpn").installed, true);
  assert.deepEqual(status.active, ["eng", "chi_sim", "jpn"]);
  assert.deepEqual(status.declinedLanguageOffers, ["jpn"]);
  status = await manager.remove("jpn");
  assert.equal(status.catalog.find((entry) => entry.code === "jpn").installed, false);
  assert.deepEqual(status.declinedLanguageOffers, ["jpn"], "permanent suppression is not cleared by install/remove");
  await manager.dispose();
  const restarted = new LanguagePackManager({ cacheDir, catalog });
  t.after(() => restarted.dispose());
  status = await restarted.getStatus();
  assert.deepEqual(status.declinedLanguageOffers, ["jpn"]);
  assert.equal(status.offerMissingLanguagePacks, true);
  assert.equal(status.autoDownloadDetected, false);
});

test("build allow-list and runtime manifest include OSD and Legacy core assets and keep OSD out of downloadable models", () => {
  for (const file of [
    "lang/osd.traineddata.gz",
    "runtime/tesseract-core-relaxedsimd.wasm.js",
    "runtime/tesseract-core-simd.wasm.js",
    "runtime/tesseract-core.wasm.js",
  ]) {
    assert.ok(ASSET_FILES[file], file);
    assert.ok(ASSET_FILES[file].bytes > 1_000_000, file);
  }
  assert.equal(ASSET_FILES["lang/osd.traineddata.gz"].package, "@tesseract.js-data/osd@1.0.0");
  assert.equal(ASSET_FILES["lang/osd.traineddata.gz"].bytes, 4_320_130);
  assert.equal(
    ASSET_FILES["lang/osd.traineddata.gz"].sha256,
    "be028ddaac8b03402b92cbf526075c068ec39a9f1dbbcd7536dddb9b22209934",
  );
});

test("model route never treats osd as a downloadable catalog language", async (t) => {
  const cacheDir = await tempDir(t);
  const catalog = fakeCatalogFor(["jpn"]);
  const manager = new LanguagePackManager({ cacheDir, catalog });
  t.after(() => manager.dispose());
  const options = {
    manager,
    catalog,
    assetRoot: new URL("../../assets/", import.meta.url),
  };
  const base = "http://127.0.0.1:9999" + LANGUAGE_MODEL_ROUTE;
  assert.equal((await languageModelResponse(new Request(base + "osd.traineddata.gz"), options)).status, 404);
  assert.equal(getLanguageEntry("osd"), null);
  assert.equal(pinnedLanguageSourceUrl("jpn"), "https://cdn.jsdelivr.net/npm/@tesseract.js-data/jpn@1.0.0/4.0.0_best_int/jpn.traineddata.gz");
});
