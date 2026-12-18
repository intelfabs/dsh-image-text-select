import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { apply as applyHost, assetResponse, ASSET_ROUTE } from "../../lib/index.js";
import { ASSET_FILES } from "../../lib/asset-manifest.js";

const CLIENT_PATH = new URL("../../lib/client.js", import.meta.url);
const SOURCE = readFileSync(CLIENT_PATH, "utf8");

function loadClient() {
  let definition;
  const created = [];
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (value) => [typeof value === "function" ? value() : value, () => {}],
    useRef: (value) => ({ current: value }),
    useEffect: () => {},
    useLayoutEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
  };
  const document = {
    querySelector: () => null,
    createElement: () => {
      const tag = { dataset: {}, style: {}, textContent: "", appendChild: () => {} };
      created.push(tag);
      return tag;
    },
    head: { appendChild: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
    body: { style: {} },
  };
  const window = { __ModuleLoader__: { load: (value) => (definition = value) } };
  const sandbox = {
    window,
    document,
    console,
    URL,
    URLSearchParams,
    Blob,
    setTimeout,
    clearTimeout,
    navigator: { userAgent: "node-test" },
    Element: class Element {},
    Uint8Array,
  };
  vm.runInContext(SOURCE, vm.createContext(sandbox));
  assert.ok(definition, "client must call window.__ModuleLoader__.load");
  const exports = definition.factory((name) => {
    if (name === "react") return React;
    throw new Error(`unexpected platform module: ${name}`);
  });
  return { exports, definition, created };
}

test("client bundle is a DSH ModuleLoader classic script requiring only shared React", () => {
  assert.match(SOURCE, /^\/\* dsh-image-text-select/);
  assert.match(SOURCE, /window\.__ModuleLoader__\.load\(\{/);
  const required = [...new Set([...SOURCE.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(required, ["react"]);
  assert.match(SOURCE, /_dsh-image-text-select\/assets\//);
  assert.doesNotMatch(SOURCE, /react-dom/);
  const { definition, exports } = loadClient();
  assert.equal(definition.id, "dsh-image-text-select");
  assert.equal(typeof exports.apply, "function");
  assert.deepEqual([...exports.inject], ["slots", "locale", "documentPreviews"]);
});

test("apply registers one external renderer and one keyed body slot; no lightbox override", () => {
  const { exports, created } = loadClient();
  const previews = [];
  const slots = [];
  const locales = [];
  const effects = [];
  const ctx = {
    locale: {
      bind: () => (key, values) =>
        values === undefined ? key : key + JSON.stringify(values),
      register: (namespace, dictionaries) => {
        locales.push({ namespace, dictionaries });
        return () => {};
      },
    },
    documentPreviews: {
      register: (definition) => {
        previews.push(definition);
        return () => {};
      },
    },
    slots: {
      inject: (name, factory) => factory(),
      register: (options, component) => {
        slots.push({ options, component });
        return () => {};
      },
    },
    effect: (factory, label) => {
      effects.push(label);
      return factory();
    },
  };
  exports.apply(ctx);
  assert.equal(previews.length, 1);
  const preview = previews[0];
  assert.equal(preview.id, exports.VIEWER_ID);
  assert.equal(preview.id, "dsh-image-text-select/viewer");
  assert.equal(preview.priority, "extension");
  assert.equal(preview.loading, "bytes-complete");
  assert.equal(preview.wrap, false);
  assert.deepEqual([...preview.extensions], ["png", "jpg", "jpeg", "webp", "bmp"]);
  assert.deepEqual([...preview.binaryExtensions], [...preview.extensions]);
  assert.equal(preview.title(), "viewerTitle");

  assert.equal(slots.length, 1, "no chat lightbox registration is allowed in v1");
  assert.equal(slots[0].options.name, "sidebar.right.tab.document");
  assert.equal(slots[0].options.key, "dsh-image-text-select/viewer");
  assert.equal(slots[0].options.locale, "imageTextSelect");
  assert.equal(typeof slots[0].component, "function");
  assert.equal(slots[0].options.inject().t("selectText"), "selectText");

  assert.equal(locales.length, 1);
  assert.equal(locales[0].namespace, "imageTextSelect");
  assert.deepEqual(Object.keys(locales[0].dictionaries.zh).sort(), Object.keys(locales[0].dictionaries.en).sort());
  assert.ok(created.some((tag) => tag.textContent.includes("[data-dsh-image-text-select]")));
  assert.ok(created.some((tag) => tag.dataset.pluginCss === "dsh-image-text-select/viewer.css"));
  assert.equal(effects.length, 3);
});

test("stylesheet is scoped to the plugin root and includes selection styling", () => {
  assert.ok(SOURCE.includes("[data-dsh-image-text-select]{"));
  assert.ok(SOURCE.includes(".dsh-its-token::selection"));
  assert.ok(SOURCE.includes("scaleX("));
  assert.ok(SOURCE.includes("touch-action:auto"));
  assert.ok(SOURCE.includes("[data-its-ocr-mode=\"select\"]"));
});

test("host route is authenticated, read-only, and allow-list based", () => {
  let route;
  let disposed = false;
  const ctx = {
    effect: (fn) => fn(),
    webServer: {
      register: (value) => {
        route = value;
        return () => { disposed = true; };
      },
    },
  };
  applyHost(ctx);
  assert.equal(route.kind, "prefix");
  assert.equal(route.path, "/_dsh-image-text-select/assets");
  assert.equal(route.auth, "required");
  assert.equal(typeof route.resource, "function");
  assert.equal(ASSET_ROUTE, "/_dsh-image-text-select/assets/");
  assert.equal(disposed, false);
  assert.deepEqual(Object.keys(ASSET_FILES).sort(), [
    "lang/chi_sim.traineddata.gz",
    "lang/eng.traineddata.gz",
    "runtime/tesseract-core-lstm.wasm.js",
    "runtime/tesseract-core-relaxedsimd-lstm.wasm.js",
    "runtime/tesseract-core-simd-lstm.wasm.js",
    "runtime/worker.min.js",
  ]);
  for (const entry of Object.values(ASSET_FILES)) {
    assert.match(entry.sha256, /^[0-9a-f]{64}$/);
    assert.match(entry.etag, /^"[0-9a-f]{32}"$/);
    assert.ok(entry.bytes > 100_000);
  }
});

test("asset route serves allow-listed bytes, ETag 304, HEAD, and rejects everything else", async () => {
  const base = "http://127.0.0.1:1234/_dsh-image-text-select/assets/";
  const worker = await assetResponse(new Request(base + "runtime/worker.min.js"));
  assert.equal(worker.status, 200);
  assert.equal(worker.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal(worker.headers.get("x-content-type-options"), "nosniff");
  assert.equal(worker.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.equal(worker.headers.get("cache-control"), "public, max-age=0, must-revalidate");
  assert.match(worker.headers.get("etag"), /^"[0-9a-f]{32}"$/);
  const bytes = new Uint8Array(await worker.arrayBuffer());
  assert.equal(bytes.length, ASSET_FILES["runtime/worker.min.js"].bytes);
  assert.ok(Buffer.from(bytes).toString("utf8").includes("Tesseract"));

  const etag = worker.headers.get("etag");
  const notModified = await assetResponse(new Request(base + "runtime/worker.min.js", { headers: { "If-None-Match": etag } }));
  assert.equal(notModified.status, 304);
  assert.equal(notModified.headers.get("etag"), etag);
  assert.equal(notModified.body, null);
  const weakMatch = await assetResponse(new Request(base + "runtime/worker.min.js", { headers: { "If-None-Match": `W/${etag}` } }));
  assert.equal(weakMatch.status, 304);

  const head = await assetResponse(new Request(base + "lang/eng.traineddata.gz", { method: "HEAD" }));
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-type"), "application/gzip");
  assert.equal(head.headers.get("content-length"), String(ASSET_FILES["lang/eng.traineddata.gz"].bytes));
  assert.equal(head.body, null);

  assert.equal((await assetResponse(new Request(base + "runtime/not-there.js"))).status, 404);
  assert.equal((await assetResponse(new Request(base + "runtime/"))).status, 404);
  assert.equal((await assetResponse(new Request(base))).status, 404);
  assert.equal((await assetResponse(new Request(base + "%2e%2e/%2e%2e/package.json"))).status, 404);
  assert.equal((await assetResponse(new Request(base + "runtime%2F..%2Fpackage.json"))).status, 404);
  assert.equal((await assetResponse(new Request(base + "runtime%5Cworker.min.js"))).status, 404);
  assert.equal((await assetResponse(new Request("http://127.0.0.1:1234/other/runtime/worker.min.js"))).status, 404);
  assert.equal((await assetResponse(new Request(base + "runtime/worker.min.js", { method: "POST" }))).status, 405);
});
