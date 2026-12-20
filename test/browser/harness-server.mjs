#!/usr/bin/env node
/** Local HTTP harness for browser E2E; uses the real host responders. */
import http from "node:http";
import { readFile } from "node:fs/promises";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ASSET_ROUTE,
  LANGUAGE_API_ROUTE,
  LANGUAGE_CATALOG,
  LANGUAGE_MODEL_ROUTE,
  LanguagePackManager,
  assetResponse,
  createLanguageApiHandler,
  languageModelResponse,
} from "../../lib/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURES = path.join(ROOT, "test", "fixtures");
const MODEL_FIXTURES = {
  deu: path.join(FIXTURES, "models", "deu.traineddata.gz"),
  jpn: path.join(FIXTURES, "models", "jpn.traineddata.gz"),
  kor: path.join(FIXTURES, "models", "kor.traineddata.gz"),
  rus: path.join(FIXTURES, "models", "rus.traineddata.gz"),
};
const ASSET_ROOT = new URL("../../assets/", import.meta.url);
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function staticFile(res, filePath, status = 200) {
  return readFile(filePath).then((bytes) => {
    // This local test server is intentionally short-lived and single-shot per
    // response; closing cleanly avoids Chromium reusing a stale keep-alive
    // socket after a cold headless launch.
    res.shouldKeepAlive = false;
    const headers = {
      "Content-Type": MIME[path.extname(filePath).toLowerCase()] ?? "application/octet-stream",
      "Content-Length": String(bytes.length),
      "Cache-Control": "no-store",
      "Connection": "close",
    };
    res.writeHead(status, headers);
    res.end(bytes);
    return status;
  });
}

function abortError(signal) {
  if (signal?.reason instanceof Error) return signal.reason;
  const error = new Error("The simulated upstream download was aborted.");
  error.name = "AbortError";
  return error;
}

function delayedModelStream(bytes, signal, delayMs, chunkSize) {
  let offset = 0;
  let aborted = false;
  return new ReadableStream({
    start(controller) {
      if (!signal) return;
      const abort = () => {
        if (aborted) return;
        aborted = true;
        try {
          controller.error(abortError(signal));
        } catch {
          // The stream was already closed.
        }
      };
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
    },
    async pull(controller) {
      if (aborted || signal?.aborted) return;
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (aborted || signal?.aborted) return;
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      const end = Math.min(bytes.length, offset + chunkSize);
      controller.enqueue(new Uint8Array(bytes.subarray(offset, end)));
      offset = end;
    },
    cancel() {
      aborted = true;
    },
  });
}

/**
 * Test-only upstream transport. It emulates the pinned CDN with the exact
 * German model bytes and supports deterministic failure/offline/cancel cases.
 * Production uses Node's HTTPS fetch directly; no test hook is packaged.
 */
function createTestModelFetch(control) {
  return async (url, init = {}) => {
    control.upstreamRequests += 1;
    control.upstreamUrls.push(String(url));
    const mode = control.mode;
    if (mode === "offline") throw new TypeError("Simulated offline network");
    if (mode === "fail") {
      return new Response("Simulated model server outage", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    const modelMatch = /@tesseract\.js-data\/(deu|jpn|kor|rus)@1\.0\.0\/4\.0\.0_best_int\/\1\.traineddata\.gz$/.exec(String(url));
    if (!modelMatch) {
      return new Response(null, { status: 404 });
    }
    let bytes = readFileSync(MODEL_FIXTURES[modelMatch[1]]);
    if (mode === "corrupt") {
      bytes = Buffer.from(bytes);
      bytes[Math.floor(bytes.length / 2)] ^= 0x01;
    }
    const chunkSize = control.chunkSize;
    const delayMs = mode === "slow" ? Math.max(control.chunkDelayMs, 160) : control.chunkDelayMs;
    return new Response(delayedModelStream(bytes, init.signal, delayMs, chunkSize), {
      status: 200,
      headers: {
        "Content-Type": "application/gzip",
        "Content-Length": String(bytes.length),
      },
    });
  };
}

export async function startHarnessServer(options = {}) {
  const requests = [];
  let flakyFailures = options.flakyFailures ?? 0;
  const ownLanguageCache = !options.languageCacheDir;
  const languageCacheDir = options.languageCacheDir
    ?? mkdtempSync(path.join(os.tmpdir(), "dsh-its-lang-"));
  if (options.languageCacheDir) mkdirSync(languageCacheDir, { recursive: true });
  const languageControl = {
    mode: options.languageMode ?? "normal",
    upstreamRequests: 0,
    upstreamUrls: [],
    chunkDelayMs: options.languageChunkDelayMs ?? 55,
    chunkSize: 64 * 1024,
  };
  const languageManager = new LanguagePackManager({
    cacheDir: languageCacheDir,
    fetchImpl: createTestModelFetch(languageControl),
    downloadTimeoutMs: 30_000,
  });
  const languageApiHandler = createLanguageApiHandler(languageManager);
  const server = http.createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const requestUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = requestUrl.pathname;
    if (pathname === "/__log") {
      const body = Buffer.from(JSON.stringify(requests));
      res.writeHead(200, { "Content-Type": "application/json", "Content-Length": String(body.length), "Cache-Control": "no-store" });
      res.end(body);
      return;
    }
    if (pathname === "/__reset-log") {
      requests.length = 0;
      res.writeHead(204, { "Cache-Control": "no-store" });
      res.end();
      return;
    }
    if (pathname === "/__lang-info") {
      const body = Buffer.from(JSON.stringify({
        mode: languageControl.mode,
        upstreamRequests: languageControl.upstreamRequests,
        upstreamUrls: languageControl.upstreamUrls,
      }));
      res.writeHead(200, { "Content-Type": "application/json", "Content-Length": String(body.length), "Cache-Control": "no-store" });
      res.end(body);
      return;
    }
    if (pathname === "/__lang-mode" || pathname === "/__lang-reset-upstream") {
      if (method !== "POST") {
        res.writeHead(405, { Allow: "POST", "Cache-Control": "no-store" });
        res.end();
        return;
      }
      if (pathname === "/__lang-mode") {
        const mode = requestUrl.searchParams.get("mode");
        if (!["normal", "slow", "fail", "offline", "corrupt"].includes(mode)) {
          res.writeHead(400, { "Cache-Control": "no-store" });
          res.end("unknown language download mode");
          return;
        }
        languageControl.mode = mode;
      } else {
        languageControl.upstreamRequests = 0;
        languageControl.upstreamUrls.length = 0;
      }
      const body = Buffer.from(JSON.stringify({ mode: languageControl.mode }));
      res.writeHead(200, { "Content-Type": "application/json", "Content-Length": String(body.length), "Cache-Control": "no-store" });
      res.end(body);
      return;
    }
    if (pathname === "/favicon.ico") {
      res.writeHead(204, { "Cache-Control": "no-store" });
      res.end();
      return;
    }
    try {
      if (pathname.startsWith(LANGUAGE_API_ROUTE)) {
        await languageApiHandler(req, res);
        requests.push({ method, url: req.url, status: res.statusCode });
        return;
      }
      if (pathname.startsWith(LANGUAGE_MODEL_ROUTE)) {
        const headers = {};
        for (const [key, value] of Object.entries(req.headers)) {
          if (typeof value === "string") headers[key] = value;
        }
        const response = await languageModelResponse(
          new Request(`http://127.0.0.1:${server.address().port}${req.url ?? "/"}`, { method, headers }),
          { manager: languageManager, catalog: LANGUAGE_CATALOG, assetRoot: ASSET_ROOT },
        );
        const outHeaders = {};
        response.headers.forEach((value, key) => { outHeaders[key] = value; });
        res.writeHead(response.status, outHeaders);
        if (response.body) res.end(Buffer.from(await response.arrayBuffer()));
        else res.end();
        requests.push({ method, url: req.url, status: response.status });
        return;
      }
      if (pathname.startsWith(ASSET_ROUTE) || pathname.startsWith("/flaky-assets/")) {
        if (pathname.startsWith("/flaky-assets/") && flakyFailures > 0) {
          flakyFailures -= 1;
          res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "0" });
          res.end("Simulated transient OCR asset outage");
          requests.push({ method, url: req.url, status: 503 });
          return;
        }
        if (options.assetDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, options.assetDelayMs));
        }
        const headers = {};
        for (const [key, value] of Object.entries(req.headers)) {
          if (typeof value === "string") headers[key] = value;
        }
        const effectiveUrl = pathname.startsWith("/flaky-assets/")
          ? req.url.replace("/flaky-assets/", ASSET_ROUTE)
          : req.url;
        const response = await assetResponse(
          new Request(new URL(effectiveUrl ?? "/", `http://127.0.0.1:${server.address().port}`), { method, headers }),
        );
        const outHeaders = {};
        response.headers.forEach((value, key) => { outHeaders[key] = value; });
        res.writeHead(response.status, outHeaders);
        if (response.body) {
          // Buffer the tiny local runtime response in the test harness. This
          // avoids a Node Readable→Web→Readable bridge edge case while still
          // exercising the production Asset responder end to end.
          const body = Buffer.from(await response.arrayBuffer());
          res.end(body);
        } else {
          res.end();
        }
        requests.push({ method, url: req.url, status: response.status });
        return;
      }
      let status = 404;
      if (pathname === "/" || pathname === "/harness.html") {
        status = await staticFile(res, path.join(ROOT, "test", "browser", "harness.html"));
      } else if (pathname === "/plugins/dsh-image-text-select/client.js") {
        status = await staticFile(res, path.join(ROOT, "lib", "client.js"));
      } else if (pathname === "/react.development.js") {
        status = await staticFile(res, path.join(ROOT, "node_modules", "react", "umd", "react.development.js"));
      } else if (pathname === "/react-dom.development.js") {
        status = await staticFile(res, path.join(ROOT, "node_modules", "react-dom", "umd", "react-dom.development.js"));
      } else if (pathname.startsWith("/fixtures/")) {
        const name = decodeURIComponent(pathname.slice("/fixtures/".length));
        const candidate = path.resolve(FIXTURES, name);
        if (candidate.startsWith(FIXTURES + path.sep) && path.dirname(candidate) === FIXTURES) {
          status = await staticFile(res, candidate);
        } else {
          res.writeHead(404, { "Cache-Control": "no-store" });
          res.end();
        }
      } else {
        res.writeHead(404, { "Cache-Control": "no-store" });
        res.end();
      }
      requests.push({ method, url: req.url, status });
    } catch (error) {
      if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
      if (!res.writableEnded) res.end(String(error?.stack ?? error));
      requests.push({ method, url: req.url, status: 500, error: String(error) });
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", resolve);
  });
  const address = server.address();
  return {
    server,
    port: address.port,
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    languageManager,
    languageControl,
    resetRequests: () => { requests.length = 0; },
    close: async () => {
      await new Promise((resolve) => server.close(() => resolve()));
      await languageManager.dispose().catch(() => {});
      if (ownLanguageCache) rmSync(languageCacheDir, { recursive: true, force: true });
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const harness = await startHarnessServer();
  console.log(`harness: ${harness.origin}/harness.html?fixture=demo_screenshot.png`);
  process.on("SIGINT", async () => { await harness.close(); process.exit(0); });
}
