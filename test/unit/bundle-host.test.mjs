import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { apply as applyHost, assetResponse, ASSET_ROUTE } from "../../lib/index.js";
import { ASSET_FILES } from "../../lib/asset-manifest.js";
import { STYLE, STYLE_TAG_ID } from "../../src/client/styles.js";

const CLIENT_PATH = new URL("../../lib/client.js", import.meta.url);
const SOURCE = readFileSync(CLIENT_PATH, "utf8");

function loadClient() {
  let definition;
  const created = [];
  const document = {
    defaultView: null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => {
      const tag = {
        dataset: {},
        style: { removeProperty() {}, setProperty() {}, getPropertyValue: () => "" },
        textContent: "",
        appendChild: () => {},
        setAttribute: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      created.push(tag);
      return tag;
    },
    head: { appendChild: () => {} },
    body: { style: {} },
    documentElement: { style: {} },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const window = {
    __ModuleLoader__: { load: (value) => (definition = value) },
    document,
    setTimeout,
    clearTimeout,
    navigator: { userAgent: "node-test" },
    MouseEvent: class MouseEvent {},
  };
  document.defaultView = window;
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
  const reactStub = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useEffect: () => {},
    useState: (initial) => [typeof initial === "function" ? initial() : initial, () => {}],
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  };
  const exports = definition.factory((name) => {
    if (name === "react") return reactStub;
    if (name === "@deepseek-ai/dsh-client-ui-primitives/client") return { Toast: () => null };
    throw new Error(`unexpected platform module: ${name}`);
  });
  return { exports, definition, created };
}

test("client bundle uses React only for the plugin settings section and registers no viewer override", () => {
  assert.match(SOURCE, /^\/\* dsh-image-text-select/);
  assert.match(SOURCE, /window\.__ModuleLoader__\.load\(\{/);
  const required = [...new Set([...SOURCE.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(
    required,
    ["@deepseek-ai/dsh-client-ui-primitives/client", "react"],
    "React renders settings; the shared DSH Toast is externalized rather than bundled",
  );
  assert.doesNotMatch(SOURCE, /react-dom/);
  assert.doesNotMatch(SOURCE, /documentPreviews\.register/);
  assert.match(SOURCE, /settings\.section/);
  assert.doesNotMatch(SOURCE, /dsh-ip-/);
  assert.doesNotMatch(SOURCE, /dsh-its-(progress|retry|menu|ocrbar|sr)/);
  assert.match(SOURCE, /_dsh-image-text-select\/assets\//);
  assert.match(SOURCE, /data-document-zoom-surface/);
  assert.match(SOURCE, /contextmenu/);
  const { definition, exports } = loadClient();
  assert.equal(definition.id, "dsh-image-text-select");
  assert.equal(typeof exports.apply, "function");
  assert.deepEqual([...exports.inject], ["slots", "locale"]);
});

test("apply starts invisible OCR and registers only the plugin-owned settings.section", () => {
  const { exports, created } = loadClient();
  const effects = [];
  const registrations = [];
  const dictionaries = {};
  const ctx = {
    effect: (factory, label) => {
      const dispose = factory();
      effects.push({ label, dispose });
      return dispose;
    },
    locale: {
      register: (namespace, value) => {
        dictionaries[namespace] = value;
        return () => {};
      },
      bind: (namespace) => (key) => dictionaries[namespace]?.en?.[key] ?? key,
    },
    slots: {
      inject: (name, factory) => {
        assert.ok(["settings.section", "shell.overlay"].includes(name));
        return factory();
      },
      register: (options, component) => {
        registrations.push({ options, component });
        return () => {};
      },
    },
  };
  const enhancer = exports.apply(ctx);
  assert.equal(effects.length, 2);
  assert.match(effects[0].label, /invisible OCR/);
  assert.equal(typeof effects[0].dispose, "function");
  assert.match(effects[1].label, /settings copy/);
  assert.equal(typeof enhancer.start, "function");
  assert.equal(typeof enhancer.stop, "function");
  assert.equal(enhancer.diagnostics.imagesSeen, 0);
  assert.equal(registrations.length, 2);
  const settings = registrations.find((entry) => entry.options.name === "settings.section");
  const overlay = registrations.find((entry) => entry.options.name === "shell.overlay");
  assert.ok(settings);
  assert.ok(overlay);
  assert.equal(settings.options.id, "dsh-image-text-select");
  assert.equal(settings.options.module, "dsh-image-text-select");
  assert.equal(settings.options.locale, "imageTextSelectLanguages");
  assert.equal(settings.options.label(), "OCR Languages");
  assert.equal(typeof settings.component, "function");
  assert.equal(overlay.options.id, "dsh-image-text-select-language-offer");
  assert.equal(overlay.options.module, "dsh-image-text-select");
  assert.equal(overlay.options.locale, "imageTextSelectLanguages");
  assert.equal(typeof overlay.component, "function");
  assert.ok(created.some((tag) => tag.textContent.includes("[data-its-overlay]")));
  assert.ok(created.some((tag) => tag.dataset.pluginCss === STYLE_TAG_ID));
  assert.ok(created.some((tag) => tag.dataset.pluginCss === "dsh-image-text-select/languages.css"));
  effects[0].dispose();
});

test("stylesheet targets only plugin overlay/fullscreen nodes, never the stock viewer", () => {
  assert.equal(STYLE_TAG_ID, "dsh-image-text-select/viewer.css");
  assert.ok(STYLE.includes("[data-its-overlay]{"));
  assert.ok(STYLE.includes(".dsh-its-token::selection"));
  assert.ok(STYLE.includes("pointer-events:auto"));
  assert.ok(STYLE.includes("user-select:text"));
  assert.ok(STYLE.includes("touch-action:manipulation"));
  assert.ok(STYLE.includes("color:transparent"));
  assert.ok(STYLE.includes("pointer-events:none"));
  assert.ok(STYLE.includes('[data-document-zoom-frame][data-dsh-its-fullscreen="true"]'));
  assert.ok(STYLE.includes('[data-document-zoom-frame][data-dsh-its-fallback-fullscreen="true"]'));
  assert.doesNotMatch(STYLE, /\[data-image-preview\]/, "no normal-mode rule over stock ImageBody");
  assert.doesNotMatch(STYLE, /\[data-dsh-image-text-select\]/, "no wrapper UI");
  assert.doesNotMatch(STYLE, /linear-gradient|checkerboard/i);
  assert.doesNotMatch(STYLE, /\.dsh-ip-/, "no custom stock-like viewer classes");
  assert.doesNotMatch(STYLE, /dsh-its-(progress|retry|menu|ocrbar|sr)/);
  assert.doesNotMatch(STYLE, /select-text|ocr-mode|data-its-action/);
});

test("stock rotation-layout helper swaps the layout box for quarter turns and preserves scale", async () => {
  const { computeRotationLayout } = await import("../../src/client/overlay.js");
  const base = { width: 400, height: 200, naturalWidth: 800, naturalHeight: 400 };
  const r90 = computeRotationLayout({ ...base, rotation: 90 });
  assert.equal(r90.surfaceWidth, 200);
  assert.equal(r90.surfaceHeight, 400);
  assert.equal(r90.left, -100);
  assert.equal(r90.top, 100);
  assert.equal(r90.scaleX, 0.5);
  assert.equal(r90.scaleY, 0.5);
  assert.equal(r90.imgTransform, "rotate(90deg)");
  assert.match(r90.overlayTransform, /translate\(-100px, 100px\) translate\(200px, 100px\) rotate\(90deg\) translate\(-200px, -100px\) scale\(0\.5, 0\.5\)/);
  const r180 = computeRotationLayout({ ...base, rotation: 180 });
  assert.equal(r180.surfaceWidth, 400);
  assert.equal(r180.surfaceHeight, 200);
  assert.equal(r180.left, 0);
  assert.equal(r180.top, 0);
  assert.match(r180.overlayTransform, /rotate\(180deg\)/);
  const r270 = computeRotationLayout({ ...base, rotation: 270 });
  assert.equal(r270.surfaceWidth, 200);
  assert.equal(r270.surfaceHeight, 400);
  assert.match(r270.overlayTransform, /rotate\(270deg\)/);
  const r450 = computeRotationLayout({ ...base, rotation: 450 });
  assert.equal(r450.rotation, 90);
  const rNeg = computeRotationLayout({ ...base, rotation: -90 });
  assert.equal(rNeg.rotation, 270);
  const zero = computeRotationLayout({ ...base, rotation: 0 });
  assert.equal(zero.overlayTransform, "translate(0px, 0px) translate(200px, 100px) rotate(0deg) translate(-200px, -100px) scale(0.5, 0.5)");
});

test("context-menu forwarding retargets a transparent token to the original stock img", async () => {
  const { forwardContextMenuEvent } = await import("../../src/client/overlay.js");
  const calls = [];
  class FakeMouseEvent {
    constructor(type, init) {
      this.type = type;
      this.init = init;
      this.defaultPrevented = false;
    }
    preventDefault() {
      this.defaultPrevented = true;
    }
  }
  const img = {
    isConnected: true,
    dispatchEvent(event) {
      calls.push({ target: "img", event });
      return true;
    },
  };
  const token = { closest: (selector) => (selector === ".dsh-its-token" ? token : null) };
  const original = {
    target: token,
    defaultPrevented: false,
    propagationStopped: false,
    clientX: 321,
    clientY: 123,
    button: 2,
    buttons: 2,
    detail: 0,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; },
  };
  const handled = forwardContextMenuEvent({ img }, original, { MouseEvent: FakeMouseEvent });
  assert.equal(handled, true);
  assert.equal(original.defaultPrevented, true);
  assert.equal(original.propagationStopped, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].target, "img");
  assert.equal(calls[0].event.type, "contextmenu");
  assert.equal(calls[0].event.init.clientX, 321);
  assert.equal(calls[0].event.init.clientY, 123);
  assert.equal(calls[0].event.init.button, 2);
  assert.equal(calls[0].event.init.bubbles, true);
  // Non-token overlay targets are untouched so the stock image receives them directly.
  const other = { target: { closest: () => null }, preventDefault() { throw new Error("must not prevent"); } };
  assert.equal(forwardContextMenuEvent({ img }, other, { MouseEvent: FakeMouseEvent }), false);
});

test("host routes are authenticated: immutable assets, management API, and catalog-validated models", () => {
  const routes = [];
  const disposed = [];
  const ctx = {
    effect: (fn) => {
      const cleanup = fn();
      if (typeof cleanup === "function") disposed.push(cleanup);
      return cleanup;
    },
    webServer: {
      register: (value) => {
        routes.push(value);
        return () => {};
      },
    },
  };
  applyHost(ctx, { cacheDir: path.join(os.tmpdir(), "dsh-its-unit-host-routes") });
  assert.equal(routes.length, 3);
  const assetRoute = routes.find((route) => route.path === "/_dsh-image-text-select/assets");
  const apiRoute = routes.find((route) => route.path === "/_dsh-image-text-select/languages");
  const modelRoute = routes.find((route) => route.path === "/_dsh-image-text-select/language-models");
  for (const route of [assetRoute, apiRoute, modelRoute]) {
    assert.equal(route.kind, "prefix");
    assert.equal(route.auth, "required");
  }
  assert.equal(typeof assetRoute.resource, "function");
  assert.equal(typeof apiRoute.handler, "function");
  assert.equal(typeof modelRoute.resource, "function");
  assert.equal(ASSET_ROUTE, "/_dsh-image-text-select/assets/");
  assert.deepEqual(Object.keys(ASSET_FILES).sort(), [
    "lang/chi_sim.traineddata.gz",
    "lang/eng.traineddata.gz",
    "lang/osd.traineddata.gz",
    "runtime/tesseract-core-lstm.wasm.js",
    "runtime/tesseract-core-relaxedsimd-lstm.wasm.js",
    "runtime/tesseract-core-relaxedsimd.wasm.js",
    "runtime/tesseract-core-simd-lstm.wasm.js",
    "runtime/tesseract-core-simd.wasm.js",
    "runtime/tesseract-core.wasm.js",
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
  assert.equal((await assetResponse(new Request(base + "%2e%2e%2e%2e/package.json"))).status, 404);
  assert.equal((await assetResponse(new Request(base + "runtime%2F..%2Fpackage.json"))).status, 404);
  assert.equal((await assetResponse(new Request(base + "runtime%5Cworker.min.js"))).status, 404);
  assert.equal((await assetResponse(new Request("http://127.0.0.1:1234/other/runtime/worker.min.js"))).status, 404);
  assert.equal((await assetResponse(new Request(base + "runtime/worker.min.js", { method: "POST" }))).status, 405);
});
