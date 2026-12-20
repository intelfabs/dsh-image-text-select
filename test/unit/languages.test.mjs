import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transform } from "esbuild";
import {
  DEFAULT_ACTIVATE_AFTER_DOWNLOAD,
  DEFAULT_ACTIVE_LANGUAGES,
  LANGUAGE_CATALOG,
  LANGUAGE_CATALOG_VERSION,
  LANGUAGE_MODEL_ROUTE,
  MAX_LANGUAGE_PACK_BYTES,
  computeLanguageSet,
  getLanguageEntry,
  languageFileName,
  languageSetFromCodes,
  pinnedLanguageSourceUrl,
  validateLanguageCatalog,
} from "../../lib/catalog.js";
import {
  LanguagePackError,
  LanguagePackManager,
  assertSafeLanguageCacheDir,
  resolveLanguageCacheDir,
} from "../../lib/language-pack-manager.js";
import { createLanguageApiHandler, languageModelResponse } from "../../lib/language-routes.js";
import { ASSET_FILES } from "../../lib/asset-manifest.js";
import { buildCacheKey } from "../../src/client/cache.js";
import { normalizeTesseractResult } from "../../src/client/normalize-result.js";
import {
  LanguageSettingsError,
  LanguageSettingsStore,
  defaultLanguageSnapshot,
  normalizeLanguageStatus,
} from "../../src/client/language-settings-store.js";
import { OcrController, OcrError } from "../../src/client/ocr-controller.js";
import { LANGUAGE_UI_DICTIONARIES, LANGUAGE_UI_NAMESPACE } from "../../src/client/language-ui-copy.js";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fakePayload = Buffer.from("pinned fake German model bytes for unit tests");

async function tempDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dsh-its-lang-unit-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function fakeCatalog(payload = fakePayload, overrides = {}) {
  return LANGUAGE_CATALOG.map((entry) => entry.code === "deu"
    ? {
        ...entry,
        bytes: payload.length,
        sha256: sha256(payload),
        ...overrides,
      }
    : entry);
}

function fakeCatalogFor(codes, payload = fakePayload) {
  return LANGUAGE_CATALOG.map((entry) => codes.includes(entry.code)
    ? {
        ...entry,
        bytes: payload.length,
        sha256: sha256(payload),
      }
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

function slowResponse(payload, observed) {
  let offset = 0;
  return new Response(new ReadableStream({
    start(controller) {
      observed.signal?.addEventListener("abort", () => {
        observed.aborted = true;
        try {
          controller.error(observed.signal.reason ?? new Error("aborted"));
        } catch {
          // Already cancelled by the consumer.
        }
      }, { once: true });
    },
    async pull(controller) {
      await delay(25);
      if (observed.signal?.aborted) return;
      if (offset >= payload.length) {
        controller.close();
        return;
      }
      controller.enqueue(new Uint8Array(payload.subarray(offset, offset + 256)));
      offset += 256;
    },
  }), {
    status: 200,
    headers: { "content-type": "application/gzip", "content-length": String(payload.length) },
  });
}

function chunkedResponse(payload, { chunkSize = 256, delayMs = 15 } = {}) {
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
  jobs = {},
  catalog = fakeCatalogFor(["deu"]),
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
    jobs,
  };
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

async function installDeu(manager) {
  await manager.startDownload("deu");
  const result = await waitForJob(manager, "deu");
  assert.equal(result.status.catalog.find((entry) => entry.code === "deu").installed, true);
  return result.status;
}

test("catalog is pinned, complete, and rejects untrusted or malformed entries", () => {
  const validation = validateLanguageCatalog();
  assert.equal(validation.ok, true);
  assert.equal(LANGUAGE_CATALOG_VERSION, 1);
  const codes = validation.entries.map((entry) => entry.code);
  assert.ok(codes.length >= 12);
  for (const code of ["eng", "chi_sim", "deu", "fra", "spa", "jpn"]) assert.ok(codes.includes(code));
  assert.deepEqual(codes.filter((code) => getLanguageEntry(code).bundled), ["eng", "chi_sim"]);
  for (const entry of validation.entries) {
    assert.match(entry.sourceUrl, /^https:\/\/cdn\.jsdelivr\.net\/npm\/@tesseract\.js-data\//);
    assert.equal(entry.sourceUrl, pinnedLanguageSourceUrl(entry.code));
    assert.match(entry.sha256, /^[0-9a-f]{64}$/);
    assert.ok(entry.bytes > 0 && entry.bytes <= MAX_LANGUAGE_PACK_BYTES);
    assert.equal(entry.license, "MIT");
    assert.ok(entry.displayName.length > 0);
    assert.ok(entry.modelVersion.length > 0);
    assert.ok(entry.sourcePackage.startsWith("@tesseract.js-data/"));
    if (entry.bundled) {
      const packaged = ASSET_FILES[`lang/${languageFileName(entry.code)}`];
      assert.equal(packaged.bytes, entry.bytes);
      assert.equal(packaged.sha256, entry.sha256);
    } else {
      assert.equal(ASSET_FILES[`lang/${languageFileName(entry.code)}`], undefined, "downloadable models are not bundled");
    }
  }
  assert.equal(getLanguageEntry("../deu"), null);
  assert.equal(getLanguageEntry("deu+fake"), null);
  const bad = [
    (catalog) => [...catalog, catalog[0]],
    (catalog) => catalog.map((entry) => entry.code === "deu" ? { ...entry, sourceUrl: "http://cdn.jsdelivr.net/npm/x" } : entry),
    (catalog) => catalog.map((entry) => entry.code === "deu" ? { ...entry, sourceUrl: "https://evil.example/deu.traineddata.gz" } : entry),
    (catalog) => catalog.map((entry) => entry.code === "deu" ? { ...entry, sourceUrl: "https://cdn.jsdelivr.net/npm/@tesseract.js-data/fra@1.0.0/4.0.0_best_int/fra.traineddata.gz" } : entry),
    (catalog) => catalog.map((entry) => entry.code === "deu" ? { ...entry, code: "../deu" } : entry),
    (catalog) => catalog.map((entry) => entry.code === "deu" ? { ...entry, sha256: "abc" } : entry),
    (catalog) => catalog.map((entry) => entry.code === "deu" ? { ...entry, bytes: MAX_LANGUAGE_PACK_BYTES + 1 } : entry),
    (catalog) => catalog.map((entry) => entry.code === "deu" ? { ...entry, bytes: 0 } : entry),
    (catalog) => catalog.map((entry) => entry.code === "deu" ? { ...entry, modelVersion: "other" } : entry),
    (catalog) => catalog.map((entry) => entry.code === "deu" ? { ...entry, sourcePackage: "@evil/deu" } : entry),
    (catalog) => catalog.map((entry) => entry.code === "deu" ? { ...entry, sourcePackageVersion: "2.0.0" } : entry),
    (catalog) => catalog.map((entry) => entry.code === "deu" ? { ...entry, license: "unknown" } : entry),
    (catalog) => catalog.map((entry) => entry.code === "deu" ? { ...entry, bundled: true } : entry),
    (catalog) => catalog.map((entry) => entry.code === "deu" ? { ...entry, displayName: " " } : entry),
    (catalog) => catalog.filter((entry) => entry.code !== "eng"),
  ];
  for (const mutate of bad) assert.throws(() => validateLanguageCatalog(mutate(LANGUAGE_CATALOG)), /Language catalog|language|Language/);
  assert.throws(() => validateLanguageCatalog([]), /Language catalog/);
});

test("cache paths are outside dependencies/app.asar and stable under the DSH home", async (t) => {
  const home = await tempDir(t);
  const envHome = path.join(home, "custom-dsh");
  assert.equal(
    resolveLanguageCacheDir({ env: { DSH_HOME: envHome }, homeDir: home }),
    path.resolve(envHome, "cache", "dsh-image-text-select", "language-packs"),
  );
  assert.equal(
    resolveLanguageCacheDir({ env: { DSH_HOME: "   " }, homeDir: home }),
    path.resolve(home, ".dsh", "cache", "dsh-image-text-select", "language-packs"),
  );
  assert.throws(
    () => resolveLanguageCacheDir({ env: { DSH_HOME: path.join(home, "node_modules", "pkg") } }),
    /outside node_modules and app\.asar/,
  );
  assert.throws(
    () => resolveLanguageCacheDir({ env: { DSH_HOME: path.join(home, "resources", "app.asar", "x") } }),
    /outside node_modules and app\.asar/,
  );
  assert.throws(() => assertSafeLanguageCacheDir(path.join(home, "project", "node_modules", "x")), LanguagePackError);
  const manager = new LanguagePackManager({ cacheDir: path.join(home, "ok-cache"), catalog: fakeCatalog() });
  const entry = getLanguageEntry("deu", manager.catalog);
  assert.ok(manager.packFile(entry).startsWith(path.join(home, "ok-cache", "packs", "deu", entry.sha256)));
  assert.throws(
    () => new LanguagePackManager({ cacheDir: path.join(home, "app.asar"), catalog: fakeCatalog() }),
    /outside node_modules and app\.asar/,
  );
});

test("download is explicit, checksum-verified, atomic, and persists across manager restarts", async (t) => {
  const cacheDir = await tempDir(t);
  const catalog = fakeCatalog();
  const calls = [];
  const manager = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return responseFor(fakePayload);
    },
  });
  t.after(() => manager.dispose());
  let status = await manager.getStatus();
  assert.equal(calls.length, 0, "reading status never touches the network");
  assert.deepEqual(status.active, [...DEFAULT_ACTIVE_LANGUAGES]);
  assert.equal(status.catalog.find((entry) => entry.code === "deu").state, "not-installed");

  const started = await manager.startDownload("deu");
  assert.equal(started.statusCode, 202);
  assert.equal(started.status.jobs.deu.phase, "downloading");
  status = (await waitForJob(manager, "deu")).status;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, pinnedLanguageSourceUrl("deu"));
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.redirect, "error");
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.equal(status.catalog.find((entry) => entry.code === "deu").state, "installed");
  assert.equal(status.jobs.deu, undefined);
  const entry = getLanguageEntry("deu", manager.catalog);
  const installedFile = manager.packFile(entry);
  assert.ok(installedFile.startsWith(path.join(cacheDir, "packs", "deu", entry.sha256)));
  assert.deepEqual(await readFile(installedFile), fakePayload);
  assert.deepEqual(await readdir(path.join(cacheDir, "tmp")), []);
  const persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  assert.equal(persisted.installed.deu.sha256, entry.sha256);
  assert.ok(!JSON.stringify(persisted).includes(cacheDir), "state stores no filesystem paths");

  assert.deepEqual((await manager.setActive(["deu", "eng"])).active, ["eng", "deu"]);
  status = await manager.getStatus();
  assert.equal(status.languageSet.languageString, "eng+deu");
  assert.deepEqual(status.languageSet.codes, ["eng", "deu"]);
  assert.equal(status.languageSet.models.find((model) => model.code === "deu").sha256, entry.sha256);

  const restartedCalls = [];
  const restarted = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async () => {
      restartedCalls.push(1);
      throw new Error("must not fetch after install");
    },
  });
  t.after(() => restarted.dispose());
  const afterRestart = await restarted.getStatus();
  assert.equal(afterRestart.catalog.find((item) => item.code === "deu").installed, true);
  assert.deepEqual(afterRestart.active, ["eng", "deu"]);
  assert.equal(restartedCalls.length, 0);
  assert.deepEqual((await restarted.readInstalledModel("deu")).bytes, fakePayload);
  assert.equal(restartedCalls.length, 0);
});

test("checksum, truncation, oversize, HTTP, and network failures discard partial downloads and retry cleanly", async (t) => {
  const catalog = fakeCatalog();
  const entry = getLanguageEntry("deu", catalog);
  const corrupt = Buffer.from(fakePayload);
  corrupt[3] ^= 0x7f;
  const cases = [
    {
      name: "checksum",
      code: "CHECKSUM_MISMATCH",
      response: () => responseFor(corrupt),
    },
    {
      name: "truncated chunked body",
      code: "SIZE_MISMATCH",
      response: () => new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(fakePayload.subarray(0, fakePayload.length - 4)));
          controller.close();
        },
      }), { status: 200, headers: { "content-type": "application/gzip" } }),
    },
    {
      name: "oversize content length",
      code: "SIZE_MISMATCH",
      response: () => responseFor(fakePayload, { "content-length": String(fakePayload.length + 10) }),
    },
    {
      name: "content length above global cap",
      code: "SIZE_MISMATCH",
      response: () => responseFor(fakePayload, { "content-length": String(MAX_LANGUAGE_PACK_BYTES + 1) }),
    },
    {
      name: "unexpected content type",
      code: "UNEXPECTED_CONTENT",
      response: () => responseFor(fakePayload, { "content-type": "text/html" }),
    },
    {
      name: "http outage",
      code: "HTTP_ERROR",
      response: () => new Response("unavailable", { status: 503, headers: { "content-type": "text/plain" } }),
    },
    {
      name: "network failure",
      code: "DOWNLOAD_FAILED",
      response: () => {
        throw new TypeError("connect ECONNREFUSED");
      },
    },
  ];
  for (const scenario of cases) {
    const cacheDir = await tempDir(t);
    let mode = scenario.name;
    const manager = new LanguagePackManager({
      cacheDir,
      catalog,
      fetchImpl: async () => {
        if (mode === "success") return responseFor(fakePayload);
        return scenario.response();
      },
    });
    t.after(() => manager.dispose());
    await manager.startDownload("deu");
    const failed = await waitForJob(manager, "deu", { error: true });
    assert.equal(failed.job.error.code, scenario.code, scenario.name);
    assert.equal(failed.status.catalog.find((item) => item.code === "deu").installed, false, scenario.name);
    assert.deepEqual(failed.status.active, [...DEFAULT_ACTIVE_LANGUAGES], scenario.name);
    assert.equal(existsSync(path.join(cacheDir, "packs", "deu", entry.sha256)), false, scenario.name);
    assert.deepEqual(await readdir(path.join(cacheDir, "tmp")), [], scenario.name);
    mode = "success";
    await manager.startDownload("deu");
    const retried = await waitForJob(manager, "deu");
    assert.equal(retried.status.catalog.find((item) => item.code === "deu").installed, true, scenario.name);
    assert.deepEqual(retried.status.active, ["eng", "chi_sim", "deu"], scenario.name);
    assert.deepEqual(await readFile(manager.packFile(entry)), fakePayload, scenario.name);
  }
});

test("cancel aborts the active upstream transfer and removes its temporary download", async (t) => {
  const cacheDir = await tempDir(t);
  const catalog = fakeCatalog();
  let cancelledResponse = null;
  let succeed = false;
  const manager = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async (_url, init) => {
      if (succeed) return responseFor(fakePayload);
      cancelledResponse = { signal: init.signal, aborted: false };
      return slowResponse(fakePayload, cancelledResponse);
    },
  });
  t.after(() => manager.dispose());
  await manager.startDownload("deu");
  const deadline = Date.now() + 3000;
  let status;
  do {
    status = await manager.getStatus();
    if (status.jobs.deu?.receivedBytes > 0) break;
    await delay(10);
  } while (Date.now() < deadline);
  assert.ok(status.jobs.deu?.receivedBytes > 0, "download reported progress before cancellation");
  const cancelled = await manager.cancelDownload("deu");
  assert.equal(cancelledResponse.aborted, true);
  assert.equal(cancelled.jobs.deu, undefined);
  assert.equal(cancelled.catalog.find((item) => item.code === "deu").installed, false);
  assert.deepEqual(cancelled.active, [...DEFAULT_ACTIVE_LANGUAGES]);
  assert.deepEqual(await readdir(path.join(cacheDir, "tmp")), []);
  assert.equal(existsSync(path.join(cacheDir, "packs", "deu")), false);
  succeed = true;
  const retried = await installDeu(manager);
  assert.deepEqual(retried.active, ["eng", "chi_sim", "deu"]);
});

test("remove, activation validation, fallback, missing files, and corrupt state are handled safely", async (t) => {
  const cacheDir = await tempDir(t);
  const catalog = fakeCatalog();
  const manager = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async () => responseFor(fakePayload),
  });
  t.after(() => manager.dispose());
  await installDeu(manager);
  await manager.setActive(["deu"]);
  assert.deepEqual((await manager.getStatus()).active, ["deu"]);
  await assert.rejects(() => manager.setActive([]), { code: "INVALID_LANGUAGE_SET" });
  await assert.rejects(() => manager.setActive(["deu", "deu"]), { code: "INVALID_LANGUAGE_SET" });
  await assert.rejects(() => manager.setActive(["deu", "fra"]), { code: "NOT_INSTALLED" });
  await assert.rejects(() => manager.setActive(["deu", "not_a_language"]), { code: "UNKNOWN_LANGUAGE" });
  await assert.rejects(() => manager.setActive("deu"), { code: "INVALID_LANGUAGE_SET" });
  await assert.rejects(() => manager.remove("eng"), { code: "BUNDLED_LANGUAGE" });
  await assert.rejects(() => manager.startDownload("eng"), { code: "ALREADY_BUNDLED" });
  await assert.rejects(() => manager.startDownload("../../etc/passwd"), { code: "UNKNOWN_LANGUAGE" });
  const removed = await manager.remove("deu");
  assert.equal(removed.catalog.find((item) => item.code === "deu").installed, false);
  assert.deepEqual(removed.active, [...DEFAULT_ACTIVE_LANGUAGES]);
  assert.equal(existsSync(path.join(cacheDir, "packs", "deu")), false);
  await assert.rejects(() => manager.setActive(["deu"]), { code: "NOT_INSTALLED" });

  await installDeu(manager);
  await manager.setActive(["eng", "deu"]);
  const entry = getLanguageEntry("deu", manager.catalog);
  const file = manager.packFile(entry);
  await rm(file);
  assert.equal(await manager.readInstalledModel("deu"), null);
  let status = await manager.getStatus();
  assert.equal(status.catalog.find((item) => item.code === "deu").installed, false);
  assert.deepEqual(status.active, ["eng"]);

  await writeFile(path.join(cacheDir, "state.json"), "{not valid json");
  const recovered = new LanguagePackManager({ cacheDir, catalog, fetchImpl: async () => { throw new Error("no network"); } });
  t.after(() => recovered.dispose());
  status = await recovered.getStatus();
  assert.deepEqual(status.active, [...DEFAULT_ACTIVE_LANGUAGES]);
  assert.ok((await readdir(cacheDir)).some((name) => name.startsWith("state.corrupt-")));
  assert.equal(status.catalog.find((item) => item.code === "deu").installed, false);
});

test("a catalog model update invalidates the old install and replaces it atomically", async (t) => {
  const cacheDir = await tempDir(t);
  const firstPayload = Buffer.from("first pinned model version payload");
  const secondPayload = Buffer.from("second pinned model version payload, changed bytes");
  const manager = new LanguagePackManager({
    cacheDir,
    catalog: fakeCatalog(firstPayload),
    fetchImpl: async () => responseFor(firstPayload),
  });
  t.after(() => manager.dispose());
  await installDeu(manager);
  await manager.setActive(["eng", "deu"]);
  const oldEntry = getLanguageEntry("deu", manager.catalog);
  const oldDir = path.join(cacheDir, "packs", "deu", oldEntry.sha256);
  assert.ok(existsSync(oldDir));

  const updatedCatalog = fakeCatalog(secondPayload);
  const updated = new LanguagePackManager({
    cacheDir,
    catalog: updatedCatalog,
    fetchImpl: async () => responseFor(secondPayload),
  });
  t.after(() => updated.dispose());
  let status = await updated.getStatus();
  assert.equal(status.catalog.find((item) => item.code === "deu").installed, false);
  assert.deepEqual(status.active, ["eng"]);
  await installDeu(updated);
  status = await updated.getStatus();
  const newEntry = getLanguageEntry("deu", updated.catalog);
  assert.ok(existsSync(updated.packFile(newEntry)));
  assert.equal(existsSync(oldDir), false, "old content-addressed version is cleaned after commit");
  assert.deepEqual((await updated.readInstalledModel("deu")).bytes, secondPayload);
});

test("model route serves only bundled or verified installed catalog codes and rejects traversal", async (t) => {
  const cacheDir = await tempDir(t);
  const catalog = fakeCatalog();
  const manager = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async () => responseFor(fakePayload),
  });
  t.after(() => manager.dispose());
  const assetRoot = new URL("../../assets/", import.meta.url);
  const base = "http://127.0.0.1:9999" + LANGUAGE_MODEL_ROUTE;
  const options = { manager, catalog, assetRoot };
  const bundled = await languageModelResponse(new Request(base + "eng.traineddata.gz"), options);
  assert.equal(bundled.status, 200);
  assert.equal(bundled.headers.get("content-type"), "application/gzip");
  assert.equal(bundled.headers.get("cache-control"), "private, max-age=0, must-revalidate");
  assert.equal((await bundled.arrayBuffer()).byteLength, ASSET_FILES["lang/eng.traineddata.gz"].bytes);
  assert.equal((await languageModelResponse(new Request(base + "deu.traineddata.gz"), options)).status, 404);

  await installDeu(manager);
  const installed = await languageModelResponse(new Request(base + "deu.traineddata.gz"), options);
  assert.equal(installed.status, 200);
  assert.deepEqual(Buffer.from(await installed.arrayBuffer()), fakePayload);
  const etag = installed.headers.get("etag");
  assert.match(etag, /^"[0-9a-f]{32}"$/);
  const head = await languageModelResponse(new Request(base + "deu.traineddata.gz", { method: "HEAD" }), options);
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), String(fakePayload.length));
  assert.equal(head.body, null);
  assert.equal((await languageModelResponse(
    new Request(base + "deu.traineddata.gz", { headers: { "If-None-Match": `W/${etag}` } }),
    options,
  )).status, 304);
  for (const bad of [
    "%2e%2e/deu.traineddata.gz",
    "..%2fdeu.traineddata.gz",
    "deu.traineddata.gz%5c..%5ceng.traineddata.gz",
    "folder/deu.traineddata.gz",
    "deu.TRAINEDDATA.gz",
    "unknown.traineddata.gz",
    "deutraineddata.gz",
  ]) {
    assert.equal((await languageModelResponse(new Request(base + bad), options)).status, 404, bad);
  }
  assert.equal((await languageModelResponse(new Request(base + "deu.traineddata.gz", { method: "POST" }), options)).status, 405);
  assert.equal((await languageModelResponse(new Request("http://127.0.0.1:9999/other/deu.traineddata.gz"), options)).status, 404);
  await manager.remove("deu");
  // force verification of the route against the now-removed install
  assert.equal((await languageModelResponse(new Request(base + "deu.traineddata.gz"), options)).status, 404);
});

test("normalized-result cache keys isolate active language sets and pinned model versions", () => {
  const engDeu = computeLanguageSet(LANGUAGE_CATALOG, ["deu", "eng"]);
  const engChi = computeLanguageSet(LANGUAGE_CATALOG, ["chi_sim", "eng"]);
  const deuOnly = computeLanguageSet(LANGUAGE_CATALOG, ["deu"]);
  assert.deepEqual(engDeu.codes, ["eng", "deu"]);
  assert.equal(engDeu.languageString, "eng+deu");
  const base = {
    hash: "image-pixel-hash",
    languages: engDeu.codes,
    models: engDeu.models,
    modelFingerprint: engDeu.fingerprint,
  };
  const key = buildCacheKey(base);
  const variants = [
    { ...base, hash: "other-image" },
    { ...base, languages: engChi.codes, models: engChi.models, modelFingerprint: engChi.fingerprint },
    { ...base, languages: deuOnly.codes, models: deuOnly.models, modelFingerprint: deuOnly.fingerprint },
    { ...base, models: engDeu.models.map((model) => model.code === "deu" ? { ...model, sha256: "0".repeat(64) } : model), modelFingerprint: "" },
    { ...base, models: engDeu.models.map((model) => model.code === "deu" ? { ...model, modelVersion: "next" } : model), modelFingerprint: "" },
  ];
  for (const variant of variants) assert.notEqual(buildCacheKey(variant), key);
  assert.equal(buildCacheKey({ ...base, languages: ["eng", "deu"] }), key, "code-only callers derive the same pinned model identity");
  assert.notEqual(buildCacheKey({ hash: "x", languages: ["eng", "deu"] }), buildCacheKey({ hash: "x", languages: ["eng"] }));
  const result = normalizeTesseractResult({ text: "", blocks: [], confidence: 0 }, {
    hash: "h",
    mime: "image/png",
    width: 10,
    height: 10,
    ocrWidth: 10,
    ocrHeight: 10,
    languages: engDeu.codes,
    modelFingerprint: engDeu.fingerprint,
  });
  assert.deepEqual(result.languages, ["eng", "deu"]);
  assert.equal(result.languageFingerprint, engDeu.fingerprint);
});

test("OCR controller reuses a warm worker and changes languages only for a new model set", async () => {
  const created = [];
  const terminated = [];
  const createWorkerImpl = async (languages, oem, options) => {
    const worker = {
      languages,
      oem,
      options,
      terminated: false,
      recognizeCalls: 0,
      async recognize() {
        this.recognizeCalls += 1;
        return { data: { text: "recognized", confidence: 92, blocks: [] } };
      },
      async terminate() {
        this.terminated = true;
        terminated.push(languages);
      },
    };
    created.push(worker);
    return worker;
  };
  const base = "http://127.0.0.1:1234/_dsh-image-text-select/assets/";
  const controller = new OcrController({
    assetBase: base,
    languageSet: computeLanguageSet(LANGUAGE_CATALOG, DEFAULT_ACTIVE_LANGUAGES),
    createWorkerImpl,
    timeoutMs: 5000,
  });
  assert.equal(controller.paths().langPath, "http://127.0.0.1:1234/_dsh-image-text-select/language-models/");
  const image = new Blob(["image"]);
  assert.equal((await controller.recognize(image)).text, "recognized");
  assert.equal((await controller.recognize(image)).text, "recognized");
  assert.equal(created.length, 1);
  assert.equal(created[0].languages, "eng+chi_sim");
  assert.equal(created[0].options.gzip, true);
  assert.equal(created[0].options.cacheMethod, "none");
  assert.equal(created[0].options.workerBlobURL, false);
  assert.equal(created[0].options.langPath, controller.paths().langPath);
  assert.equal(created[0].recognizeCalls, 2);
  assert.equal(terminated.length, 0);

  const sameAgain = computeLanguageSet(LANGUAGE_CATALOG, ["chi_sim", "eng"]);
  assert.equal(controller.setLanguageSet(sameAgain), false);
  assert.equal(terminated.length, 0);
  assert.equal(created[0].terminated, false);

  const engDeu = computeLanguageSet(LANGUAGE_CATALOG, ["eng", "deu"]);
  assert.equal(controller.setLanguageSet(engDeu), true);
  assert.equal(created[0].terminated, true);
  assert.deepEqual(terminated, ["eng+chi_sim"]);
  assert.equal((await controller.recognize(image)).text, "recognized");
  assert.equal(created.length, 2);
  assert.equal(created[1].languages, "eng+deu", "only active languages load; installed-only models are absent");
  assert.doesNotMatch(created[1].languages, /chi_sim|jpn|fra/);

  controller.setLanguageSet(engDeu);
  assert.equal(created.length, 2, "no worker is recreated when the fingerprint is unchanged");
  controller.dispose();
  assert.equal(created[1].terminated, true);
});

test("OCR controller cancels an in-flight worker creation when the language set changes", async () => {
  let resolveFirst;
  let calls = 0;
  const terminated = [];
  const controller = new OcrController({
    assetBase: "http://127.0.0.1:1234/_dsh-image-text-select/assets/",
    languageSet: computeLanguageSet(LANGUAGE_CATALOG, ["eng"]),
    createWorkerImpl: () => {
      calls += 1;
      if (calls === 1) {
        return new Promise((resolve) => {
          resolveFirst = () => resolve({
            async recognize() { return { data: { text: "stale", blocks: [] } }; },
            terminate() { terminated.push("stale"); return Promise.resolve(); },
          });
        });
      }
      return Promise.resolve({
        async recognize() { return { data: { text: "fresh", blocks: [] } }; },
        terminate() { terminated.push("fresh"); return Promise.resolve(); },
      });
    },
    timeoutMs: 5000,
  });
  const first = controller.recognize(new Blob(["image"]));
  await delay(1);
  controller.setLanguageSet(computeLanguageSet(LANGUAGE_CATALOG, ["eng", "deu"]));
  resolveFirst();
  await assert.rejects(first, (error) => error instanceof OcrError && error.code === "CANCELLED");
  await delay(5);
  assert.deepEqual(terminated, ["stale"]);
  assert.equal((await controller.recognize(new Blob(["image"]))).text, "fresh");
  assert.equal(calls, 2);
  controller.dispose();
});

test("settings store normalizes catalog data, polls active jobs, and notifies language transitions", async () => {
  // A fake local API keeps polling deterministic and verifies client behavior.
  let hostState = normalizeLanguageStatus({
    schemaVersion: 1,
    catalog: fakeCatalog().map((entry) => ({ code: entry.code, installed: entry.bundled, state: entry.bundled ? "bundled" : "not-installed" })),
    active: ["eng", "chi_sim"],
    languageSet: {},
    jobs: { deu: { phase: "downloading", percent: 25, receivedBytes: 5, totalBytes: fakePayload.length } },
  });
  assert.equal(hostState.catalog.find((entry) => entry.code === "deu").installed, false);
  assert.equal(hostState.jobs.deu.percent, 25);
  assert.equal(hostState.languageSet.languageString, "eng+chi_sim");
  const unknown = normalizeLanguageStatus({
    schemaVersion: 1,
    catalog: [{ code: "evil", installed: true, state: "installed" }],
    active: ["evil", "deu"],
    jobs: { evil: { phase: "error" } },
  });
  assert.equal(unknown.catalog.some((entry) => entry.code === "evil"), false);
  assert.deepEqual(unknown.active, [...DEFAULT_ACTIVE_LANGUAGES]);
  assert.equal(unknown.jobs.evil, undefined);
  assert.throws(() => normalizeLanguageStatus({ schemaVersion: 2, catalog: [] }), /invalid response/);

  let posts = 0;
  const api = {
    async getStatus() {
      return hostState;
    },
    async post(action, body) {
      posts += 1;
      if (action === "active") {
        assert.deepEqual(body.languages, ["eng", "deu"]);
        hostState = normalizeLanguageStatus({
          schemaVersion: 1,
          catalog: fakeCatalog().map((entry) => ({ code: entry.code, installed: entry.bundled || entry.code === "deu", state: entry.bundled ? "bundled" : entry.code === "deu" ? "installed" : "not-installed" })),
          active: ["eng", "deu"],
          jobs: {},
        });
      }
      return hostState;
    },
  };
  const store = new LanguageSettingsStore({ api, catalog: LANGUAGE_CATALOG, pollIntervalMs: 20 });
  const notifications = [];
  const unsubscribe = store.subscribe((snapshot) => notifications.push(snapshot.languageSet.languageString));
  await store.ensureLoaded();
  assert.equal(store.getSnapshot().loaded, true);
  assert.deepEqual(store.getSnapshot().active, [...DEFAULT_ACTIVE_LANGUAGES]);
  await store.setActive(["eng", "deu"]);
  assert.equal(posts, 1);
  assert.equal(store.getSnapshot().languageSet.languageString, "eng+deu");
  assert.equal(
    store.getSnapshot().languageSet.models.find((model) => model.code === "deu").sha256,
    getLanguageEntry("deu").sha256,
  );
  assert.ok(notifications.includes("eng+deu"));
  unsubscribe();
  store.dispose();
});

test("management UI dictionaries exist for every supported locale and keep copy outside the viewer", () => {
  assert.equal(LANGUAGE_UI_NAMESPACE, "imageTextSelectLanguages");
  assert.deepEqual(Object.keys(LANGUAGE_UI_DICTIONARIES).sort(), ["en", "zh"]);
  assert.deepEqual(Object.keys(LANGUAGE_UI_DICTIONARIES.en).sort(), Object.keys(LANGUAGE_UI_DICTIONARIES.zh).sort());
  for (const dictionary of Object.values(LANGUAGE_UI_DICTIONARIES)) {
    for (const value of Object.values(dictionary)) assert.equal(typeof value, "string");
  }
  assert.equal(typeof languageSetFromCodes, "function");
  assert.match(LANGUAGE_CATALOG.find((entry) => entry.code === "deu").displayName, /German/);
  assert.equal(
    LANGUAGE_UI_DICTIONARIES.en.activateAfterDownload,
    "Activate language packs after download.",
  );
  assert.match(LANGUAGE_UI_DICTIONARIES.en.activateAfterDownloadHint, /active OCR languages automatically/i);
  assert.match(LANGUAGE_UI_DICTIONARIES.zh.activateAfterDownload, /下载后自动启用语言包/);
  assert.match(LANGUAGE_UI_DICTIONARIES.zh.activateAfterDownloadHint, /仅下载并安装/);
});

test("activation preference defaults on for fresh and legacy state and persists only explicit false", async (t) => {
  assert.equal(DEFAULT_ACTIVATE_AFTER_DOWNLOAD, true);
  const cacheDir = await tempDir(t);
  const catalog = fakeCatalog();
  let manager = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async () => responseFor(fakePayload),
  });
  let status = await manager.getStatus();
  assert.equal(status.activateAfterDownload, true);
  let persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  assert.equal(persisted.activateAfterDownload, true);
  assert.equal(defaultLanguageSnapshot(catalog).activateAfterDownload, true);

  status = await manager.setActivateAfterDownload(false);
  assert.equal(status.activateAfterDownload, false);
  assert.deepEqual(status.active, [...DEFAULT_ACTIVE_LANGUAGES]);
  persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  assert.equal(persisted.activateAfterDownload, false);

  await installDeu(manager);
  assert.deepEqual((await manager.getStatus()).active, [...DEFAULT_ACTIVE_LANGUAGES], "disabled install stays inactive");
  await manager.dispose();

  const restarted = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async () => {
      throw new Error("status must not use the network");
    },
  });
  t.after(() => restarted.dispose());
  status = await restarted.getStatus();
  assert.equal(status.activateAfterDownload, false);
  assert.equal(status.catalog.find((item) => item.code === "deu").installed, true);
  assert.deepEqual(status.active, [...DEFAULT_ACTIVE_LANGUAGES]);

  const store = new LanguageSettingsStore({
    api: { getStatus: async () => status, post: async () => status },
    catalog,
    pollIntervalMs: 20,
  });
  await store.ensureLoaded();
  assert.equal(store.getSnapshot().activateAfterDownload, false);
  store.dispose();

  // Simulate a v0.4.1 installation: installed, inactive German plus no saved preference.
  persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  delete persisted.activateAfterDownload;
  await writeFile(path.join(cacheDir, "state.json"), JSON.stringify(persisted, null, 2) + "\n");
  const legacy = new LanguagePackManager({ cacheDir, catalog });
  t.after(() => legacy.dispose());
  status = await legacy.getStatus();
  assert.equal(status.activateAfterDownload, true, "missing legacy preference migrates to enabled");
  assert.equal(status.catalog.find((item) => item.code === "deu").installed, true);
  assert.deepEqual(status.active, [...DEFAULT_ACTIVE_LANGUAGES], "legacy installed-but-inactive German is not activated");
  persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  assert.equal(persisted.activateAfterDownload, true, "migrated default is written atomically to disk");

  await writeFile(path.join(cacheDir, "state.json"), JSON.stringify({ ...persisted, activateAfterDownload: "false" }, null, 2));
  const malformedPreference = new LanguagePackManager({ cacheDir, catalog });
  t.after(() => malformedPreference.dispose());
  status = await malformedPreference.getStatus();
  assert.equal(status.activateAfterDownload, true, "only an explicit boolean false opts out");
  assert.deepEqual(status.active, [...DEFAULT_ACTIVE_LANGUAGES]);
});

test("enabled successful downloads activate newly installed packs in canonical catalog order", async (t) => {
  const cacheDir = await tempDir(t);
  const catalog = fakeCatalogFor(["deu", "fra"]);
  const manager = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async () => responseFor(fakePayload),
  });
  t.after(() => manager.dispose());
  let status = await installDeu(manager);
  assert.equal(status.activateAfterDownload, true);
  assert.deepEqual(status.active, ["eng", "chi_sim", "deu"]);
  assert.equal(status.languageSet.languageString, "eng+chi_sim+deu");
  assert.deepEqual(
    status.catalog.filter((entry) => status.active.includes(entry.code)).map((entry) => entry.code),
    ["eng", "chi_sim", "deu"],
  );

  await manager.setActive(["chi_sim"]);
  await manager.startDownload("fra");
  status = (await waitForJob(manager, "fra")).status;
  assert.equal(status.catalog.find((entry) => entry.code === "fra").installed, true);
  assert.deepEqual(status.active, ["chi_sim", "fra"], "existing active set is preserved and inactive installed German stays inactive");
  const persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  assert.equal(persisted.activateAfterDownload, true);
  assert.deepEqual(persisted.active, ["chi_sim", "fra"]);
  assert.deepEqual(Object.keys(persisted.installed).sort(), ["deu", "fra"]);
});

test("disabled downloads install without activating and toggling never changes installed languages", async (t) => {
  const cacheDir = await tempDir(t);
  const catalog = fakeCatalogFor(["deu", "fra"]);
  const manager = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async () => responseFor(fakePayload),
  });
  t.after(() => manager.dispose());
  await manager.setActivateAfterDownload(false);
  let status = await installDeu(manager);
  assert.deepEqual(status.active, [...DEFAULT_ACTIVE_LANGUAGES]);
  assert.equal(status.activateAfterDownload, false);
  assert.equal(status.languageSet.languageString, "eng+chi_sim");

  status = await manager.setActivateAfterDownload(true);
  assert.deepEqual(status.active, [...DEFAULT_ACTIVE_LANGUAGES], "enabling does not retroactively activate installed German");
  assert.equal(status.catalog.find((entry) => entry.code === "deu").installed, true);

  await manager.setActive(["eng", "deu"]);
  status = await manager.setActivateAfterDownload(false);
  assert.deepEqual(status.active, ["eng", "deu"], "disabling does not deactivate existing active German");
  await manager.startDownload("fra");
  status = (await waitForJob(manager, "fra")).status;
  assert.equal(status.catalog.find((entry) => entry.code === "fra").installed, true);
  assert.deepEqual(status.active, ["eng", "deu"], "disabled future download is installed only");
  const persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  assert.equal(persisted.activateAfterDownload, false);
  assert.deepEqual(persisted.active, ["eng", "deu"]);
});

test("in-flight downloads honor the host setting persisted at commit time", async (t) => {
  for (const scenario of [
    { name: "turned off during transfer", initial: true, during: false, activates: false },
    { name: "turned on during transfer", initial: false, during: true, activates: true },
  ]) {
    const payload = Buffer.alloc(4096, scenario.activates ? 0x61 : 0x62);
    const cacheDir = await tempDir(t);
    const catalog = fakeCatalogFor(["deu"], payload);
    const manager = new LanguagePackManager({
      cacheDir,
      catalog,
      fetchImpl: async () => chunkedResponse(payload),
    });
    t.after(() => manager.dispose());
    if (!scenario.initial) await manager.setActivateAfterDownload(false);
    await manager.startDownload("deu");
    const deadline = Date.now() + 3000;
    let during;
    do {
      during = await manager.getStatus();
      if (during.jobs.deu?.receivedBytes > 0) break;
      await delay(5);
    } while (Date.now() < deadline);
    assert.ok(during.jobs.deu?.receivedBytes > 0, `${scenario.name}: transfer started before preference change`);
    assert.equal(during.activateAfterDownload, scenario.initial);
    const toggled = await manager.setActivateAfterDownload(scenario.during);
    assert.equal(toggled.activateAfterDownload, scenario.during);
    const finished = (await waitForJob(manager, "deu")).status;
    assert.equal(finished.catalog.find((entry) => entry.code === "deu").installed, true, scenario.name);
    assert.equal(finished.activateAfterDownload, scenario.during, scenario.name);
    assert.deepEqual(
      finished.active,
      scenario.activates ? ["eng", "chi_sim", "deu"] : [...DEFAULT_ACTIVE_LANGUAGES],
      scenario.name,
    );
    const persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
    assert.equal(persisted.activateAfterDownload, scenario.during, scenario.name);
    assert.deepEqual(persisted.active, finished.active, scenario.name);
  }
});

test("already-installed idempotent download requests do not reactivate an inactive language", async (t) => {
  const cacheDir = await tempDir(t);
  const catalog = fakeCatalog();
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
  let status = await installDeu(manager);
  assert.deepEqual(status.active, ["eng", "chi_sim", "deu"]);
  await manager.setActive(["eng"]);
  const idempotent = await manager.startDownload("deu");
  assert.equal(idempotent.statusCode, 200);
  assert.equal(calls, 1, "already-installed status is returned without another download");
  assert.deepEqual(idempotent.status.active, ["eng"], "installed-but-inactive German remains inactive");
  assert.equal(idempotent.status.activateAfterDownload, true);
});

test("preferences API validates booleans, persists changes, and never retroactively activates packs", async (t) => {
  const cacheDir = await tempDir(t);
  const catalog = fakeCatalog();
  const manager = new LanguagePackManager({
    cacheDir,
    catalog,
    fetchImpl: async () => responseFor(fakePayload),
  });
  t.after(() => manager.dispose());
  await manager.setActivateAfterDownload(false);
  await installDeu(manager);
  const handler = createLanguageApiHandler(manager);

  let result = await invokeApi(handler, { method: "GET", url: "/_dsh-image-text-select/languages/status" });
  assert.equal(result.status, 200);
  assert.equal(result.body.activateAfterDownload, false);
  assert.equal(result.body.catalog.find((entry) => entry.code === "deu").installed, true);
  assert.deepEqual(result.body.active, [...DEFAULT_ACTIVE_LANGUAGES]);

  for (const invalid of [undefined, null, "false", 0, 1, {}]) {
    result = await invokeApi(handler, {
      method: "POST",
      body: { activateAfterDownload: invalid },
    });
    assert.equal(result.status, 400);
    assert.equal(result.body.error.code, "INVALID_SETTING");
  }
  assert.equal((await manager.getStatus()).activateAfterDownload, false, "rejected values do not mutate state");

  result = await invokeApi(handler, { method: "POST", body: { activateAfterDownload: true } });
  assert.equal(result.status, 200);
  assert.equal(result.body.activateAfterDownload, true);
  assert.deepEqual(result.body.active, [...DEFAULT_ACTIVE_LANGUAGES], "enabling preference does not activate installed German");
  let persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  assert.equal(persisted.activateAfterDownload, true);
  assert.deepEqual(persisted.active, [...DEFAULT_ACTIVE_LANGUAGES]);

  result = await invokeApi(handler, {
    method: "POST",
    body: { activateAfterDownload: false },
    headers: { origin: "http://evil.example" },
  });
  assert.equal(result.status, 403);
  assert.equal(result.body.error.code, "ORIGIN_MISMATCH");
  assert.equal((await invokeApi(handler, { method: "GET" })).status, 405);

  result = await invokeApi(handler, { method: "POST", body: { activateAfterDownload: false } });
  assert.equal(result.status, 200);
  assert.equal(result.body.activateAfterDownload, false);
  persisted = JSON.parse(await readFile(path.join(cacheDir, "state.json"), "utf8"));
  assert.equal(persisted.activateAfterDownload, false);
});

test("settings store exposes the preference, posts changes, notifies activation, and surfaces failures", async () => {
  assert.equal(normalizeLanguageStatus(rawStatus()).activateAfterDownload, true);
  assert.equal(normalizeLanguageStatus(rawStatus({ activateAfterDownload: true })).activateAfterDownload, true);
  assert.equal(normalizeLanguageStatus(rawStatus({ activateAfterDownload: false })).activateAfterDownload, false);
  assert.equal(normalizeLanguageStatus(rawStatus({ activateAfterDownload: "false" })).activateAfterDownload, true);
  const fallback = defaultLanguageSnapshot(fakeCatalog());
  assert.equal(fallback.activateAfterDownload, true);
  assert.equal(fallback.loaded, false);

  let server = rawStatus();
  let failPreferences = false;
  const posts = [];
  const api = {
    async getStatus() {
      return server;
    },
    async post(action, body) {
      posts.push({ action, body });
      if (action === "preferences") {
        if (failPreferences) throw new LanguageSettingsError("HOST_UNREACHABLE", "Language service unavailable.");
        server = { ...server, activateAfterDownload: body.activateAfterDownload };
      } else if (action === "download") {
        server = rawStatus({
          installed: ["deu"],
          active: ["eng", "chi_sim", "deu"],
          activateAfterDownload: server.activateAfterDownload,
        });
      }
      return server;
    },
  };
  const store = new LanguageSettingsStore({ api, catalog: fakeCatalogFor(["deu"]), pollIntervalMs: 20 });
  const snapshots = [];
  const unsubscribe = store.subscribe((snapshot) => {
    snapshots.push({ active: [...snapshot.active], activateAfterDownload: snapshot.activateAfterDownload });
  });
  try {
    await store.ensureLoaded();
    assert.equal(store.getSnapshot().activateAfterDownload, true);

    await store.setActivateAfterDownload(false);
    assert.equal(store.getSnapshot().activateAfterDownload, false);
    assert.deepEqual(posts.at(-1), { action: "preferences", body: { activateAfterDownload: false } });
    assert.deepEqual(store.getSnapshot().active, [...DEFAULT_ACTIVE_LANGUAGES]);

    failPreferences = true;
    const postCount = posts.length;
    await assert.rejects(() => store.setActivateAfterDownload(true), { code: "HOST_UNREACHABLE" });
    assert.equal(posts.length, postCount + 1);
    assert.equal(store.getSnapshot().activateAfterDownload, false, "failed save leaves the last host value unchanged");

    await assert.rejects(() => store.setActivateAfterDownload("false"), { code: "INVALID_SETTING" });
    assert.equal(posts.length, postCount + 1, "invalid local input is not posted");
    failPreferences = false;

    await store.download("deu");
    assert.deepEqual(store.getSnapshot().active, ["eng", "chi_sim", "deu"]);
    assert.equal(store.getSnapshot().languageSet.languageString, "eng+chi_sim+deu");
    assert.ok(snapshots.some((item) => item.active.join("+") === "eng+chi_sim+deu"));
    assert.ok(snapshots.some((item) => item.activateAfterDownload === false));
    assert.notEqual(
      buildCacheKey({
        hash: "same-image",
        languages: store.getSnapshot().languageSet.codes,
        models: store.getSnapshot().languageSet.models,
        modelFingerprint: store.getSnapshot().languageSet.fingerprint,
      }),
      buildCacheKey({
        hash: "same-image",
        languages: DEFAULT_ACTIVE_LANGUAGES,
      }),
    );
  } finally {
    unsubscribe();
    store.dispose();
  }
});

test("management UI renders the automatic activation checkbox checked by default, off when disabled, and in both locales", async () => {
  // The source component is JSX; transform it for this non-bundled Node test while keeping the same React instance.
  const uiSource = await readFile(new URL("../../src/client/language-settings-ui.js", import.meta.url), "utf8");
  const transformed = await transform(uiSource, { loader: "jsx", format: "esm", jsx: "transform" });
  const asModuleUrl = (relative) => pathToFileURL(path.resolve(new URL(relative, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"))).href;
  const moduleCode = transformed.code
    .replaceAll('from "react"', `from "${pathToFileURL(path.resolve("node_modules/react/index.js")).href}"`)
    .replaceAll('from "./management-styles.js"', `from "${asModuleUrl("../../src/client/management-styles.js")}"`)
    .replaceAll('from "./language-ui-copy.js"', `from "${asModuleUrl("../../src/client/language-ui-copy.js")}"`);
  const { LanguageSettingsPanel } = await import(`data:text/javascript;base64,${Buffer.from(moduleCode).toString("base64")}`);
  const snapshot = { ...defaultLanguageSnapshot(fakeCatalog()), loaded: true, loading: false };
  const storeFor = (value) => ({
    subscribe: () => () => {},
    getSnapshot: () => value,
    ensureLoaded: async () => value,
  });
  const translate = (dictionary) => (key) => dictionary[key] ?? key;
  const inputTag = (html) => /<input[^>]*data-its-activate-after-download="true"[^>]*>/.exec(html)?.[0] ?? "";

  const defaultHtml = renderToStaticMarkup(React.createElement(LanguageSettingsPanel, {
    store: storeFor(snapshot),
    t: translate(LANGUAGE_UI_DICTIONARIES.en),
  }));
  assert.ok(inputTag(defaultHtml).includes('type="checkbox"'));
  assert.ok(inputTag(defaultHtml).includes('checked=""'), "fresh/default snapshot renders checked");
  assert.ok(defaultHtml.includes("Activate language packs after download."));
  assert.ok(defaultHtml.includes("Newly downloaded languages are added to the active OCR languages automatically."));
  assert.doesNotMatch(defaultHtml, /data-its-overlay|data-document-zoom-frame/, "only the plugin management section is rendered");

  const disabledHtml = renderToStaticMarkup(React.createElement(LanguageSettingsPanel, {
    store: storeFor({ ...snapshot, activateAfterDownload: false }),
    t: translate(LANGUAGE_UI_DICTIONARIES.en),
  }));
  assert.ok(inputTag(disabledHtml).length > 0);
  assert.equal(inputTag(disabledHtml).includes("checked"), false, "explicitly disabled snapshot renders unchecked");

  const chineseHtml = renderToStaticMarkup(React.createElement(LanguageSettingsPanel, {
    store: storeFor({ ...snapshot, activateAfterDownload: false }),
    t: translate(LANGUAGE_UI_DICTIONARIES.zh),
  }));
  assert.ok(chineseHtml.includes("下载后自动启用语言包。"));
  assert.ok(chineseHtml.includes("取消勾选后仅下载并安装。"));
  assert.equal(inputTag(chineseHtml).includes("checked"), false);
});
