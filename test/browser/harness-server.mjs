#!/usr/bin/env node
/** Local HTTP harness for browser E2E; uses the real host asset responder. */
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assetResponse, ASSET_ROUTE } from "../../lib/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURES = path.join(ROOT, "test", "fixtures");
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

export async function startHarnessServer(options = {}) {
  const requests = [];
  let flakyFailures = options.flakyFailures ?? 0;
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
    if (pathname === "/favicon.ico") {
      res.writeHead(204, { "Cache-Control": "no-store" });
      res.end();
      return;
    }
    try {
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
    resetRequests: () => { requests.length = 0; },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const harness = await startHarnessServer();
  console.log(`harness: ${harness.origin}/harness.html?fixture=demo_screenshot.png`);
  process.on("SIGINT", async () => { await harness.close(); process.exit(0); });
}
