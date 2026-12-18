#!/usr/bin/env node
/**
 * Browser E2E for dsh-image-text-select.
 * Runs the actual built ModuleLoader client bundle + real host asset responder
 * + real Tesseract WASM worker in Microsoft Edge (Playwright), then drives
 * native mouse selection, copy, cache, error, stale-result, and mobile layout.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { startHarnessServer } from "./harness-server.mjs";
import { characterErrorRate } from "../../src/client/normalize-result.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURES = path.join(ROOT, "test", "fixtures");
const EVIDENCE = path.join(ROOT, "evidence", "browser");
const RESULTS = path.join(ROOT, "test-results");
mkdirSync(EVIDENCE, { recursive: true });
mkdirSync(RESULTS, { recursive: true });
const EDGE = process.env.EDGE_PATH || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
if (!existsSync(EDGE)) throw new Error(`Microsoft Edge not found at ${EDGE}; set EDGE_PATH.`);
const manifest = JSON.parse(readFileSync(path.join(FIXTURES, "manifest.json"), "utf8"));
const META = new Map(manifest.fixtures.map((entry) => [entry.name, entry]));
const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", bmp: "image/bmp" };
const BENIGN_CONSOLE = [
  /^Warning: Parameter not found:/,
  /^Estimating resolution as \d+$/,
  /^Detected \d+ diacritics$/,
];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const normalizeClipboard = (value) => String(value ?? "").replace(/\r\n?/g, "\n");
const sha256File = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const expected = (name) => normalizeClipboard(readFileSync(path.join(FIXTURES, name + ".txt"), "utf8")).replace(/\r\n?/g, "\n").trim();
const mimeOf = (name) => MIME[name.split(".").pop().toLowerCase()];

const report = {
  startedAt: new Date().toISOString(),
  edge: EDGE,
  plugin: "0.1.0",
  tesseract: "7.0.0",
  tests: [],
  matrix: [],
  timings: {},
  consoleWarningsObserved: [],
};
const results = [];
let failedGroups = 0;

async function must(name, fn) {
  try {
    const detail = await fn();
    report.tests.push({ name, ok: true, detail: detail === undefined ? null : detail });
    console.log(`PASS  ${name}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
    return detail;
  } catch (error) {
    report.tests.push({ name, ok: false, error: error?.stack ?? String(error) });
    console.log(`FAIL  ${name} — ${error?.message ?? error}`);
    throw error;
  }
}

async function group(name, fn) {
  try {
    await fn();
  } catch (error) {
    failedGroups += 1;
    console.error(`GROUP ABORTED: ${name}: ${error?.message ?? error}`);
  }
}

const browser = await chromium.launch({
  executablePath: EDGE,
  headless: true,
});
report.browserVersion = await browser.version();
const main = await startHarnessServer();
const extraServers = [];

function attachCollectors(page, origin, allowed = []) {
  const collector = { consoleErrors: [], benign: [], pageErrors: [], external: [], httpRequests: [] };
  page.on("pageerror", (error) => collector.pageErrors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (BENIGN_CONSOLE.some((pattern) => pattern.test(text))) {
      collector.benign.push(text);
      return;
    }
    if (allowed.some((pattern) => pattern.test(text))) return;
    collector.consoleErrors.push(text);
  });
  page.on("request", (request) => {
    const url = request.url();
    collector.httpRequests.push({ url, method: request.method() });
    if (/^https?:/i.test(url)) {
      const parsed = new URL(url);
      // Edge may inject its own local AdGuard extension requests into this Windows profile.
      const browserExtensionNoise = /(^|\.)adguard\.org$/i.test(parsed.hostname);
      if (parsed.origin !== origin && !browserExtensionNoise) collector.external.push(url);
    }
  });
  return collector;
}

async function newHarnessPage(context, origin, options = {}) {
  const page = await context.newPage();
  page.setDefaultTimeout(options.timeout ?? 30000);
  const collector = attachCollectors(page, origin, options.allowedConsole ?? []);
  const url = new URL("/harness.html", origin);
  url.searchParams.set("fixture", options.fixture ?? "demo_screenshot.png");
  if (options.lang) url.searchParams.set("lang", options.lang);
  if (options.assetBase) url.searchParams.set("assetBase", options.assetBase);
  if (options.debug) url.searchParams.set("debug", "1");
  await page.goto(url.href, { waitUntil: "load" });
  await waitImageReady(page);
  return { page, collector, url: url.href };
}

async function waitImageReady(page, name) {
  await page.waitForFunction((wanted) => {
    const root = document.querySelector("[data-its-viewer]");
    const img = document.querySelector("[data-its-image]");
    if (!root || !img) return false;
    if (root.dataset.itsState !== "ready" || img.naturalWidth <= 0) return false;
    if (wanted && !(img.alt || "").includes(wanted)) return false;
    return true;
  }, name ?? null, { timeout: 20000 });
}

async function waitTerminal(page, timeout = 45000) {
  await page.waitForFunction(() => {
    const status = document.querySelector("[data-its-viewer]")?.dataset.itsOcrStatus;
    return status === "ready" || status === "empty" || status === "error";
  }, null, { timeout });
}

async function getTokens(page) {
  return page.locator(".dsh-its-token").evaluateAll((elements) =>
    elements.map((element, index) => {
      const rect = element.getBoundingClientRect();
      return {
        index,
        id: element.dataset.tokenId,
        line: element.dataset.lineId,
        text: element.textContent,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom },
        style: {
          left: element.style.left,
          top: element.style.top,
          fontSize: element.style.fontSize,
          transform: element.style.transform,
        },
      };
    }),
  );
}

async function clearSelection(page) {
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
}

async function dragTokenRange(page, from, to, options = {}) {
  await clearSelection(page);
  const startInset = options.startInset ?? Math.min(2, Math.max(0.5, from.rect.width * 0.15));
  const endInset = options.endInset ?? Math.min(2, Math.max(0.5, to.rect.width * 0.15));
  const midX = (from.rect.x + from.rect.width + to.rect.x) / 2;
  const startY = from.rect.y + from.rect.height / 2;
  const endY = to.rect.y + to.rect.height / 2;
  await page.mouse.move(from.rect.x + startInset, startY);
  await page.mouse.down();
  await page.mouse.move(midX, startY, { steps: 5 });
  await page.mouse.move(to.rect.x + to.rect.width - endInset, endY, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(180);
}

async function readClipboard(page) {
  return normalizeClipboard(await page.evaluate(() => navigator.clipboard.readText()));
}

async function copyShortcut(page) {
  await page.keyboard.press("Control+c");
  await page.waitForTimeout(220);
  return readClipboard(page);
}

async function readIdbRecords(page) {
  return page.evaluate(async () => {
    const records = await new Promise((resolve, reject) => {
      const request = indexedDB.open("dsh-image-text-select", 1);
      request.onerror = () => reject(request.error ?? new Error("IDB open failed"));
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("ocr-results")) return resolve([]);
        const tx = db.transaction("ocr-results", "readonly");
        const all = tx.objectStore("ocr-results").getAll();
        all.onsuccess = () => resolve(all.result);
        all.onerror = () => reject(all.error ?? new Error("IDB getAll failed"));
      };
    });
    return records;
  });
}

async function waitStoredResult(page, name, timeout = 8000) {
  const meta = META.get(name);
  const mime = mimeOf(name);
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const records = await readIdbRecords(page);
    const matches = records
      .filter((record) => {
        const source = record?.result?.source;
        return source && source.width === meta.width && source.height === meta.height && source.mime === mime;
      })
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    if (matches.length > 0) return matches[0];
    await sleep(80);
  }
  throw new Error(`Timed out waiting for IndexedDB result for ${name}`);
}

function assertNoUnexpectedConsole(collector) {
  assert.deepEqual(collector.pageErrors, [], "no uncaught page errors");
  assert.deepEqual(collector.consoleErrors, [], "no unexpected console.error entries");
  assert.deepEqual(collector.external, [], "no external network requests");
  if (collector.benign.length > 0) {
    report.consoleWarningsObserved.push(...new Set(collector.benign));
  }
}

async function screenshot(page, name) {
  const file = path.join(EVIDENCE, name);
  await page.screenshot({ path: file });
  return file;
}

function assetLog(log) {
  return log.filter((entry) => String(entry.url ?? "").includes("/_dsh-image-text-select/assets/"));
}

const demoHashBefore = sha256File(path.join(FIXTURES, "demo_screenshot.png"));
const chineseHashBefore = sha256File(path.join(FIXTURES, "demo_chinese.png"));

// ─────────────────────────────────────────────────────────────────────────────
// A. English primary workflow in the real browser bundle
// ─────────────────────────────────────────────────────────────────────────────
await group("English desktop workflow", async () => {
  let contextA;
  await must("fresh browser context grants clipboard access", async () => {
    contextA = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await contextA.grantPermissions(["clipboard-read", "clipboard-write"], { origin: main.origin });
    return "1280×900";
  });
  let page, collector;
  await must("harness renders bundled plugin client with idle image and lazy OCR (no asset requests yet)", async () => {
    main.resetRequests();
    ({ page, collector } = await newHarnessPage(contextA, main.origin, { fixture: "demo_screenshot.png" }));
    const info = await page.evaluate(() => window.__harnessInfo);
    assert.equal(info.preview, "dsh-image-text-select/viewer");
    assert.equal(info.slot, "sidebar.right.tab.document");
    assert.deepEqual(info.extensions, ["png", "jpg", "jpeg", "webp", "bmp"]);
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-status"), "idle");
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-mode"), "browse");
    assert.equal(await page.locator(".dsh-its-token").count(), 0);
    assert.equal(await page.locator('[data-its-action="select-text"]').isEnabled(), true);
    assert.equal(await page.locator('[data-its-action="copy-all"]').isDisabled(), true);
    assert.equal(assetLog(main.requests).length, 0, "no OCR runtime fetched before user gesture");
    await screenshot(page, "01-ready-before-ocr.png");
    return "idle, browse, no overlay, no OCR asset fetches";
  });
  let coldMs, statusLog;
  await must("Select text runs bundled WASM OCR locally, reports progress, and becomes Select mode", async () => {
    await page.evaluate(() => {
      window.__statusLog = [];
      const root = document.querySelector("[data-its-viewer]");
      const record = () => {
        const status = root.dataset.itsOcrStatus;
        const text = root.querySelector("[data-its-status]")?.textContent ?? "";
        const last = window.__statusLog[window.__statusLog.length - 1];
        if (!last || last.status !== status || last.text !== text) {
          window.__statusLog.push({ status, text, at: performance.now() });
        }
      };
      record();
      const observer = new MutationObserver(record);
      observer.observe(root, { attributes: true, attributeFilter: ["data-its-ocr-status", "data-its-ocr-mode"], subtree: true, childList: true, characterData: true });
      window.__statusObserver = observer;
    });
    const start = Date.now();
    await page.locator('[data-its-action="select-text"]').click();
    await waitTerminal(page, 45000);
    coldMs = Date.now() - start;
    report.timings.coldOcrMs = coldMs;
    statusLog = await page.evaluate(() => { window.__statusObserver?.disconnect(); return window.__statusLog; });
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-status"), "ready");
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-mode"), "select");
    assert.equal((await page.locator('[data-its-action="select-text"]').innerText()).trim(), "Done");
    assert.equal(await page.locator('[data-its-action="select-text"]').getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator('[data-its-action="copy-all"]').isEnabled(), true);
    const statuses = statusLog.map((entry) => entry.status);
    assert.ok(statuses.includes("preparing"), "preparing state observed");
    assert.ok(statuses.includes("ready"), "ready state observed");
    assert.ok(statusLog.some((entry) => /Recognizing… \d+%/.test(entry.text)), `recognizing progress text observed: ${JSON.stringify(statusLog)}`);
    assert.ok(statusLog.some((entry) => /Preparing OCR… \d+%/.test(entry.text)), "preparing progress text observed");
    return { coldMs, states: statusLog };
  });
  let stored, tokens;
  await must("all OCR assets load from the plugin route with 200 and no external CDN requests", async () => {
    const requests = assetLog(main.requests);
    const paths = requests.map((entry) => new URL(entry.url, main.origin).pathname);
    assert.equal(requests.length, 4, JSON.stringify(requests));
    assert.ok(requests.every((entry) => entry.status === 200));
    assert.ok(paths.includes("/_dsh-image-text-select/assets/runtime/worker.min.js"));
    assert.ok(paths.some((p) => /\/runtime\/tesseract-core-(relaxedsimd|simd|lstm)-lstm\.wasm\.js$/.test(p)));
    assert.ok(paths.includes("/_dsh-image-text-select/assets/lang/eng.traineddata.gz"));
    assert.ok(paths.includes("/_dsh-image-text-select/assets/lang/chi_sim.traineddata.gz"));
    assert.ok(collector.httpRequests.some((req) => req.url.endsWith("/_dsh-image-text-select/assets/runtime/worker.min.js")));
    assert.ok(collector.httpRequests.some((req) => req.url.endsWith("/_dsh-image-text-select/assets/lang/chi_sim.traineddata.gz")));
    assert.ok(requests.some((entry) => entry.status === 200));
    return paths.map((p) => p.split("/assets/")[1]);
  });
  await must("normalized result is persisted locally and DOM spans match its tokens", async () => {
    stored = await waitStoredResult(page, "demo_screenshot.png");
    const result = stored.result;
    assert.equal(result.schemaVersion, 1);
    assert.equal(result.engine, "tesseract.js");
    assert.equal(result.engineVersion, "7.0.0");
    assert.deepEqual(result.languages, ["eng", "chi_sim"]);
    assert.equal(result.text, expected("demo_screenshot.png"));
    assert.equal(characterErrorRate(result.text, expected("demo_screenshot.png")), 0);
    assert.equal(result.source.width, 1180);
    assert.equal(result.source.height, 520);
    assert.equal(result.tokens.length, 46);
    assert.match(result.source.hash, /^[0-9a-f]{64}$/);
    tokens = await getTokens(page);
    assert.equal(tokens.length, result.tokens.length);
    await page.waitForFunction(() => {
      const spans = [...document.querySelectorAll(".dsh-its-token")];
      return spans.length > 0 && spans.every((span) => /^scaleX\([0-9.]+\)$/.test(span.style.transform));
    });
    tokens = await getTokens(page);
    tokens.forEach((token, index) => {
      const normalized = result.tokens[index];
      assert.equal(token.id, normalized.id);
      assert.equal(token.line, normalized.lineId);
      assert.equal(token.text, normalized.text);
      assert.equal(token.style.left, normalized.bbox[0] + "px");
      assert.equal(token.style.top, normalized.bbox[1] + "px");
      assert.equal(token.style.fontSize, normalized.bbox[3] - normalized.bbox[1] + "px");
      const scale = Number(token.style.transform.match(/scaleX\(([0-9.]+)\)/)?.[1]);
      assert.ok(Number.isFinite(scale) && scale > 0);
    });
    await screenshot(page, "02-text-ready-overlay.png");
    return { tokens: tokens.length, confidence: result.confidence, key: stored.key };
  });
  await must("single-word mouse drag highlights and Ctrl+C copies the exact word", async () => {
    const target = tokens.find((token) => token.text === "pixels");
    await dragTokenRange(page, target, target, { startInset: 2, endInset: 2 });
    assert.equal((await page.evaluate(() => window.getSelection().toString())).trim(), "pixels");
    const clip = await copyShortcut(page);
    assert.equal(clip, "pixels");
    await screenshot(page, "03-select-single-word.png");
    return clip;
  });
  await must("mouse drag across an English sentence highlights and copies exactly", async () => {
    const line = tokens.filter((token) => token.line === "l1");
    await dragTokenRange(page, line[0], line[line.length - 1]);
    const raw = await page.evaluate(() => window.getSelection().toString());
    assert.equal(raw.trim(), expected("demo_screenshot.png").split("\n")[1]);
    const clip = await copyShortcut(page);
    assert.equal(clip, expected("demo_screenshot.png").split("\n")[1]);
    await screenshot(page, "04-select-english-sentence.png");
    return clip;
  });
  await must("multi-line mouse selection preserves each OCR line break", async () => {
    const from = tokens.find((token) => token.text === "turns");
    const to = tokens.find((token) => token.text === "sentence");
    await dragTokenRange(page, from, to);
    const lines = expected("demo_screenshot.png").split("\n");
    const wanted = "turns the pixels in this sidebar preview into real text.\nTurn on Select text, then drag across a sentence";
    assert.equal(wanted, lines[1].slice(lines[1].indexOf("turns")) + "\n" + lines[2].slice(0, lines[2].indexOf("sentence") + "sentence".length));
    const clip = await copyShortcut(page);
    assert.equal(clip, wanted);
    await screenshot(page, "05-select-multiline.png");
    return { characters: clip.length, lines: clip.split("\n").length };
  });
  await must("partial-token drag preserves the partially selected characters", async () => {
    const target = tokens.find((token) => token.text === "preview");
    await clearSelection(page);
    const y = target.rect.y + target.rect.height / 2;
    await page.mouse.move(target.rect.x + 2, y);
    await page.mouse.down();
    await page.mouse.move(target.rect.x + target.rect.width * 0.5, y, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(180);
    const raw = await page.evaluate(() => window.getSelection().toString());
    const clip = await copyShortcut(page);
    assert.ok(raw.length > 0, "partial selection is non-empty");
    assert.equal(clip, normalizeClipboard(raw).trim());
    assert.ok("preview".startsWith(clip), `clipboard ${clip} is a prefix of the token`);
    assert.ok(clip.length < "preview".length, "selection is genuinely partial");
    return { raw, clip };
  });
  await must("Copy all uses the full normalized OCR text and shows Copied feedback", async () => {
    await clearSelection(page);
    await page.locator('[data-its-action="copy-all"]').click();
    await page.waitForTimeout(220);
    const clip = await readClipboard(page);
    assert.equal(clip, expected("demo_screenshot.png"));
    assert.equal(await page.locator('[data-its-action="copy-all"]').getAttribute("data-copy-state"), "copied");
    assert.equal((await page.locator('[data-its-action="copy-all"]').innerText()).trim(), "Copied");
    await screenshot(page, "06-copy-all-feedback.png");
    return { lines: clip.split("\n").length, characters: clip.length };
  });
  await must("Select mode suppresses image panning; Done restores browse drag/pan and disables token selection", async () => {
    await clearSelection(page);
    const stage = await page.locator("[data-its-stage]").boundingBox();
    const frameTransform = () => page.locator("[data-its-frame]").evaluate((el) => el.style.transform);
    const before = await frameTransform();
    await page.mouse.move(stage.x + 18, stage.y + 18);
    await page.mouse.down();
    await page.mouse.move(stage.x + 96, stage.y + 68, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(160);
    assert.equal(await frameTransform(), before, "drag in Select mode did not pan image");
    await page.locator('[data-its-action="select-text"]').click();
    await page.waitForTimeout(120);
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-mode"), "browse");
    assert.equal((await page.locator('[data-its-action="select-text"]').innerText()).trim(), "Select text");
    assert.equal(await page.evaluate(() => window.getSelection().toString()), "");
    const pointerEvents = await page.locator(".dsh-its-token").first().evaluate((el) => getComputedStyle(el).pointerEvents);
    assert.equal(pointerEvents, "none");
    await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
    await page.mouse.down();
    await page.mouse.move(stage.x + stage.width / 2 - 64, stage.y + stage.height / 2 - 38, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(160);
    assert.notEqual(await frameTransform(), before, "browse drag panned image");
    await page.locator('[data-action="fit"]').click();
    await page.waitForTimeout(180);
    assert.equal(await page.locator('[data-action="fit"]').getAttribute("data-active"), "true");
    return { pointerEvents, panRestored: true };
  });
  await must("zoom transforms the image and spans together with no highlight drift", async () => {
    await page.locator('[data-its-action="select-text"]').click();
    await page.waitForTimeout(120);
    const tokenBefore = (await getTokens(page)).find((token) => token.text === "pixels");
    const frameBefore = await page.locator("[data-its-frame]").boundingBox();
    const src = stored.result.source;
    const bbox = stored.result.tokens.find((token) => token.text === "pixels").bbox;
    const normalizedBefore = {
      cx: (tokenBefore.rect.x + tokenBefore.rect.width / 2 - frameBefore.x) / frameBefore.width,
      cy: (tokenBefore.rect.y + tokenBefore.rect.height / 2 - frameBefore.y) / frameBefore.height,
    };
    assert.ok(Math.abs(normalizedBefore.cx - (bbox[0] + bbox[2]) / 2 / src.width) < 0.006);
    assert.ok(Math.abs(normalizedBefore.cy - (bbox[1] + bbox[3]) / 2 / src.height) < 0.006);
    await page.locator('[data-action="zoom-in"]').click();
    await page.waitForTimeout(260);
    const tokenAfter = (await getTokens(page)).find((token) => token.text === "pixels");
    const frameAfter = await page.locator("[data-its-frame]").boundingBox();
    const frameRatio = frameAfter.width / frameBefore.width;
    const tokenRatio = tokenAfter.rect.width / tokenBefore.rect.width;
    assert.ok(frameRatio > 1.2 && frameRatio < 1.3, `zoom factor ${frameRatio}`);
    assert.ok(Math.abs(tokenRatio / frameRatio - 1) < 0.02, `token/frame zoom ratios ${tokenRatio} / ${frameRatio}`);
    const normalizedAfter = {
      cx: (tokenAfter.rect.x + tokenAfter.rect.width / 2 - frameAfter.x) / frameAfter.width,
      cy: (tokenAfter.rect.y + tokenAfter.rect.height / 2 - frameAfter.y) / frameAfter.height,
    };
    assert.ok(Math.abs(normalizedAfter.cx - normalizedBefore.cx) < 0.006);
    assert.ok(Math.abs(normalizedAfter.cy - normalizedBefore.cy) < 0.006);
    const stageAfter = await page.locator("[data-its-stage]").boundingBox();
    const line2Visible = (await getTokens(page)).filter(
      (token) =>
        token.line === "l2" &&
        token.rect.x >= stageAfter.x + 1 &&
        token.rect.right <= stageAfter.x + stageAfter.width - 1,
    );
    await dragTokenRange(page, line2Visible[0], line2Visible[line2Visible.length - 1]);
    const clip = await copyShortcut(page);
    const wanted = line2Visible.map((token) => token.text).join(" ");
    assert.equal(clip, wanted);
    assert.ok(wanted.length > 40 && wanted.endsWith("mouse."), "visible portion of zoomed line selected");
    await screenshot(page, "07-zoomed-selection-aligned.png");
    const assetsBefore = assetLog(main.requests).length;
    assert.equal(assetsBefore, 4, "mode toggling/zoom did not relaunch OCR");
    await page.locator('[data-action="fit"]').click();
    await page.waitForTimeout(200);
    return { frameRatio, tokenRatio: Number(tokenRatio.toFixed(4)), drift: normalizedAfter.cx - normalizedBefore.cx };
  });
  await must("reopening after a page reload hits IndexedDB instantly without fetching OCR assets", async () => {
    const recordsBefore = await readIdbRecords(page);
    assert.ok(recordsBefore.length >= 1);
    main.resetRequests();
    await page.reload({ waitUntil: "load" });
    await waitImageReady(page, "demo_screenshot.png");
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-status"), "idle");
    assert.equal(await page.locator(".dsh-its-token").count(), 0);
    assert.equal(assetLog(main.requests).length, 0);
    const start = Date.now();
    await page.locator('[data-its-action="select-text"]').click();
    await waitTerminal(page, 10000);
    const cacheMs = Date.now() - start;
    report.timings.cacheHitOcrMs = cacheMs;
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-status"), "ready");
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-mode"), "select");
    assert.equal(await page.locator(".dsh-its-token").count(), 46);
    assert.equal(assetLog(main.requests).length, 0, "persistent cache hit launched no worker and fetched no asset");
    assert.ok(cacheMs < coldMs, `cache hit ${cacheMs}ms should beat cold ${coldMs}ms`);
    const clipStart = Date.now();
    await page.locator('[data-its-action="copy-all"]').click();
    await page.waitForTimeout(180);
    assert.equal(await readClipboard(page), expected("demo_screenshot.png"));
    report.timings.cacheHitCopyMs = Date.now() - clipStart;
    await screenshot(page, "08-cached-reopen.png");
    return { cacheMs, coldMs, records: recordsBefore.length };
  });
  await must("English workflow produced no uncaught errors or external requests", async () => {
    assertNoUnexpectedConsole(collector);
    return { benignTesseractMessages: [...new Set(collector.benign)].length };
  });
  await contextA.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// B. Simplified Chinese and mixed Chinese/English
// ─────────────────────────────────────────────────────────────────────────────
await group("Chinese and mixed language workflows", async () => {
  const contextB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await contextB.grantPermissions(["clipboard-read", "clipboard-write"], { origin: main.origin });
  let page, collector, tokens, stored;
  await must("Chinese UI labels, OCR, per-character tokens, Copy all, native selection and Ctrl+C work", async () => {
    main.resetRequests();
    ({ page, collector } = await newHarnessPage(contextB, main.origin, { fixture: "demo_chinese.png", lang: "zh" }));
    assert.equal((await page.locator('[data-its-action="select-text"]').innerText()).trim(), "选择文字");
    assert.match(await page.locator("[data-its-status]").innerText(), /OCR 待命/);
    await page.locator('[data-its-action="select-text"]').click();
    await waitTerminal(page, 45000);
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-status"), "ready");
    assert.equal((await page.locator('[data-its-action="select-text"]').innerText()).trim(), "完成");
    stored = await waitStoredResult(page, "demo_chinese.png");
    assert.equal(stored.result.text, expected("demo_chinese.png"));
    assert.equal(characterErrorRate(stored.result.text, expected("demo_chinese.png")), 0);
    tokens = await getTokens(page);
    assert.equal(tokens.length, stored.result.tokens.length);
    assert.ok(tokens.length >= 70);
    assert.ok(tokens.filter((token) => /^[\u4e00-\u9fff]$/.test(token.text)).length > 40, "Chinese tokens are single-character spans");
    assert.ok(!tokens.some((token) => token.text.includes(" ")), "no whitespace-only tokens");
    const chineseChars = tokens.filter((token) => /^[\u4e00-\u9fff]$/.test(token.text));
    assert.ok(chineseChars.slice(0, 6).every((token) => token.style.transform.startsWith("scaleX(")));
    const line2 = tokens.filter((token) => token.line === "l1");
    await dragTokenRange(page, line2[0], line2[line2.length - 1]);
    const raw = await page.evaluate(() => window.getSelection().toString());
    const expectedLine2 = expected("demo_chinese.png").split("\n")[1];
    assert.equal(raw.trim(), expectedLine2);
    const clip = await copyShortcut(page);
    assert.equal(clip, expectedLine2);
    assert.ok(!clip.includes(" "), "no spaces inserted between Chinese tokens");
    await screenshot(page, "09-chinese-selected.png");
    const line4 = tokens.filter((token) => token.line === "l3");
    await dragTokenRange(page, line4[0], line4[line4.length - 1]);
    const mixedClip = await copyShortcut(page);
    assert.equal(mixedClip, expected("demo_chinese.png").split("\n")[3]);
    await clearSelection(page);
    await page.locator('[data-its-action="copy-all"]').click();
    await page.waitForTimeout(200);
    assert.equal(await readClipboard(page), expected("demo_chinese.png"));
    assert.equal((await page.locator('[data-its-action="copy-all"]').innerText()).trim(), "已复制");
    assertNoUnexpectedConsole(collector);
    return { tokens: tokens.length, confidence: stored.result.confidence, lines: stored.result.lines.length };
  });
  await must("mixed Chinese/English paragraph OCR is exact; selected line and Copy all copy cleanly", async () => {
    collector.benign.length = 0;
    await page.evaluate(() => window.__harness.loadFixture("demo_mixed.png"));
    await waitImageReady(page, "demo_mixed.png");
    await page.waitForFunction(() => document.querySelector("[data-its-viewer]")?.dataset.itsOcrStatus === "idle");
    assert.equal(await page.locator(".dsh-its-token").count(), 0, "old Chinese overlay cleared on image switch");
    await page.locator('[data-its-action="select-text"]').click();
    await waitTerminal(page, 45000);
    const mixedStored = await waitStoredResult(page, "demo_mixed.png");
    assert.equal(mixedStored.result.text, expected("demo_mixed.png"));
    assert.equal(characterErrorRate(mixedStored.result.text, expected("demo_mixed.png")), 0);
    assert.match(mixedStored.result.text, /支持 eng 和 chi_sim 两种语言。/);
    assert.match(mixedStored.result.text, /Ctrl\+C 复制/);
    const mixedTokens = await getTokens(page);
    const line = mixedTokens.filter((token) => token.line === "l1");
    await dragTokenRange(page, line[0], line[line.length - 1]);
    const selected = await copyShortcut(page);
    assert.equal(selected, expected("demo_mixed.png").split("\n")[1]);
    await screenshot(page, "10-mixed-selected.png");
    await clearSelection(page);
    await page.locator('[data-its-action="copy-all"]').click();
    await page.waitForTimeout(200);
    assert.equal(await readClipboard(page), expected("demo_mixed.png"));
    assertNoUnexpectedConsole(collector);
    return { tokens: mixedTokens.length, confidence: mixedStored.result.confidence };
  });
  await contextB.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// C. Fixture matrix: formats, EXIF, downscale, no-text, failure modes, quality
// ─────────────────────────────────────────────────────────────────────────────
await group("Fixture and quality matrix", async () => {
  const contextC = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await contextC.grantPermissions(["clipboard-read", "clipboard-write"], { origin: main.origin });
  main.resetRequests();
  const files = manifest.fixtures.map((entry) => entry.name);
  const { page, collector } = await newHarnessPage(contextC, main.origin, { fixture: files[0] });
  const records = [];
  let first = true;
  for (const name of files) {
    try {
      if (!first) {
        await page.evaluate((fixture) => window.__harness.loadFixture(fixture), name);
        await waitImageReady(page, name);
        await page.waitForFunction(() => {
          const root = document.querySelector("[data-its-viewer]");
          return root?.dataset.itsOcrStatus === "idle" && document.querySelectorAll(".dsh-its-token").length === 0;
        });
      }
      first = false;
      const start = Date.now();
      await page.locator('[data-its-action="select-text"]').click();
      await waitTerminal(page, 60000);
      const elapsedMs = Date.now() - start;
      const status = await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-status");
      const meta = META.get(name);
      let storedRow = null;
      if (status === "ready" || status === "empty") {
        storedRow = await waitStoredResult(page, name);
      }
      const expectedText = normalizeClipboard(meta.expected).trim();
      const actual = storedRow?.result?.text ?? "";
      const cer = characterErrorRate(actual, expectedText);
      const domTokens = await page.locator(".dsh-its-token").count();
      const mode = await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-mode");
      const selectDisabled = await page.locator('[data-its-action="select-text"]').isDisabled();
      const copyDisabled = await page.locator('[data-its-action="copy-all"]').isDisabled();
      const statusText = await page.locator("[data-its-status]").innerText();
      const entry = {
        fixture: name,
        status,
        elapsedMs,
        confidence: storedRow?.result?.confidence ?? null,
        lines: storedRow?.result?.lines?.length ?? 0,
        tokens: storedRow?.result?.tokens?.length ?? 0,
        domTokens,
        mode,
        selectDisabled,
        copyDisabled,
        statusText,
        actual,
        expected: expectedText,
        cer,
        source: storedRow?.result?.source ?? null,
        ocrInput: storedRow?.result?.ocrInput ?? null,
        bestEffort: Boolean(meta.bestEffort || name === "no_text.png"),
      };
      records.push(entry);
      report.matrix.push(entry);
      assert.equal(status, name === "no_text.png" ? "empty" : "ready", `${name} terminal status`);
      assert.equal(domTokens, entry.tokens, `${name} DOM token count matches normalized result`);
      if (name === "no_text.png") {
        assert.equal(entry.tokens, 0);
        assert.equal(actual, "");
        assert.equal(await page.locator('[data-its-action="copy-all"]').isDisabled(), true);
      } else {
        assert.ok(entry.tokens > 0, `${name} produced tokens`);
        assert.ok((await page.locator("[data-its-image]").evaluate((el) => el.naturalWidth)) > 0, `${name} image remains visible`);
      }
      if (name === "no_text.png") await screenshot(page, "17-no-text-graceful.png");
      console.log(`  matrix ${name.padEnd(20)} ${status.padEnd(5)} ${String(elapsedMs).padStart(5)}ms conf=${entry.confidence === null ? "-" : entry.confidence.toFixed(1)} tokens=${entry.tokens} CER=${(cer * 100).toFixed(1)}%`);
    } catch (error) {
      report.matrix.push({ fixture: name, error: error?.stack ?? String(error) });
      throw error;
    }
  }
  const byName = new Map(records.map((row) => [row.fixture, row]));
  await must("clear upright English, Chinese, mixed, dark, phone, rotated, transparent, WebP and BMP fixtures are exact (CER 0)", async () => {
    const exact = ["en_paragraph.png", "demo_screenshot.png", "demo_chinese.png", "demo_mixed.png", "dark_mode.png", "phone_tall.png", "rotated_scan.png", "transparent.png", "webp_sample.webp", "bmp_sample.bmp"];
    for (const name of exact) assert.equal(byName.get(name)?.cer, 0, `${name} CER`);
    assert.equal(byName.get("webp_sample.webp").actual, "WEBP image\nRecognized locally in the browser.");
    assert.equal(byName.get("bmp_sample.bmp").actual, "BMP image\nRecognized locally in the browser.");
    assert.equal(byName.get("dark_mode.png").lines, 3);
    assert.equal(byName.get("phone_tall.png").lines, 14);
    return exact.map((name) => ({ name, ms: byName.get(name).elapsedMs }));
  });
  await must("EXIF-rotated JPEG displays upright at 640×340 and boxes map to the displayed orientation", async () => {
    const row = byName.get("exif_rotated.jpg");
    assert.equal(row.status, "ready");
    assert.equal(row.source.width, 640);
    assert.equal(row.source.height, 340);
    assert.equal(row.actual, expected("exif_rotated.jpg"));
    assert.equal(row.cer, 0);
    assert.equal(row.lines, 3);
    return { source: row.source, text: row.actual };
  });
  await must("large wide PNG is downscaled for OCR but boxes map back to 3400×820 original pixels", async () => {
    const row = byName.get("wide_large.png");
    assert.equal(row.status, "ready");
    assert.equal(row.source.width, 3400);
    assert.equal(row.source.height, 820);
    assert.equal(row.ocrInput.width, 2800);
    assert.equal(row.ocrInput.height, 675);
    assert.ok(Math.abs(row.ocrInput.scaleX - 3400 / 2800) < 1e-9);
    assert.ok(Math.abs(row.ocrInput.scaleY - 820 / 675) < 1e-9);
    assert.equal(row.cer, 0);
    const record = await page.evaluate(async () => {
      const rows = await (async () => {
        const all = await new Promise((resolve, reject) => {
          const req = indexedDB.open("dsh-image-text-select", 1);
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const tx = req.result.transaction("ocr-results", "readonly");
            const get = tx.objectStore("ocr-results").getAll();
            get.onsuccess = () => resolve(get.result);
            get.onerror = () => reject(get.error);
          };
        });
        return all;
      })();
      return rows.find((entry) => entry.result.source.width === 3400 && entry.result.source.height === 820)?.result ?? null;
    });
    assert.ok(record);
    assert.ok(record.tokens.every((token) => token.bbox[0] >= 0 && token.bbox[2] <= 3400 && token.bbox[1] >= 0 && token.bbox[3] <= 820));
    const last = record.tokens.find((token) => token.text.includes("0123456789"));
    assert.ok(last && last.bbox[2] > 900 && last.bbox[2] <= 3400, `rightmost large-image token mapped into original coordinates: ${last?.bbox}`);
    assert.ok(record.tokens[0].bbox[0] >= 100, "first token mapped from OCR x≈130 into original 3400px space");
    return { ocrInput: row.ocrInput, lastTokenBBox: last?.bbox };
  });
  await must("no-text shapes end in graceful empty state, keep the image, and disable Copy all", async () => {
    const row = byName.get("no_text.png");
    assert.equal(row.status, "empty");
    assert.equal(row.tokens, 0);
    assert.equal(row.actual, "");
    assert.equal(row.mode, "browse");
    assert.equal(row.selectDisabled, true);
    assert.equal(row.copyDisabled, true);
    assert.match(row.statusText, /No text found/);
    return "No text found; image visible; Select off";
  });
  await must("simple table uses PSM3 fallback and preserves one row per line (minor OCR punctuation noted)", async () => {
    const row = byName.get("simple_table.png");
    assert.equal(row.status, "ready");
    assert.equal(row.lines, 4);
    assert.ok(row.tokens >= 20);
    assert.ok(row.cer <= 0.03, `table CER ${row.cer}`);
    return { actual: row.actual, cer: row.cer };
  });
  await must("deliberately tiny text and compact mixed fixture show measured degradation; code gets best effort", async () => {
    const tiny = byName.get("tiny_text.png");
    const compactMixed = byName.get("mixed_zh_en.png");
    const code = byName.get("code_label.png");
    assert.equal(tiny.status, "ready");
    assert.ok(tiny.cer > 0 && tiny.cer <= 0.05, `tiny CER ${tiny.cer}`);
    assert.equal(compactMixed.status, "ready");
    assert.ok(compactMixed.cer > 0 && compactMixed.cer <= 0.08, `compact mixed CER ${compactMixed.cer}`);
    assert.equal(code.status, "ready");
    assert.ok(code.actual.includes("function greet(name)") && code.actual.includes('return "Hello, " + name;') && code.actual.includes('greet("world")'));
    return { tinyCer: tiny.cer, compactMixedCer: compactMixed.cer, code: code.actual };
  });
  await must("matrix completed with no uncaught errors or external requests", async () => {
    assertNoUnexpectedConsole(collector);
    return { benignTesseractMessages: [...new Set(collector.benign)].length };
  });
  report.timings.matrix = Object.fromEntries(records.map((row) => [row.fixture, row.elapsedMs]));
  await contextC.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// D. Forced asset failure, Retry recovery, corrupt image state
// ─────────────────────────────────────────────────────────────────────────────
await group("Error recovery and corrupt image", async () => {
  const flaky = await startHarnessServer({ flakyFailures: 1 });
  extraServers.push(flaky);
  const contextD = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await contextD.grantPermissions(["clipboard-read", "clipboard-write"], { origin: flaky.origin });
  let page, collector;
  await must("first OCR asset failure shows concise error + Retry while keeping image usable", async () => {
    ({ page, collector } = await newHarnessPage(contextD, flaky.origin, {
      fixture: "demo_screenshot.png",
      assetBase: "/flaky-assets/",
      allowedConsole: [/Failed to load resource/, /Failed to load worker script/i],
    }));
    await page.locator('[data-its-action="select-text"]').click();
    await waitTerminal(page, 20000);
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-status"), "error");
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-mode"), "browse");
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-state"), "ready");
    assert.ok((await page.locator("[data-its-image]").evaluate((el) => el.naturalWidth)) === 1180);
    assert.equal(await page.locator('[data-its-action="retry"]').isVisible(), true);
    assert.equal(await page.locator('[data-its-action="copy-all"]').isDisabled(), true);
    assert.equal(await page.locator('[data-its-action="select-text"]').isDisabled(), true);
    const text = await page.locator("[data-its-status]").innerText();
    assert.ok(text.length > 0 && !/undefined/i.test(text), `error copy: ${text}`);
    assert.equal(flaky.requests.filter((entry) => entry.url.includes("/flaky-assets/runtime/worker.min.js")).length, 1);
    assert.equal(flaky.requests.find((entry) => entry.url.includes("/flaky-assets/runtime/worker.min.js"))?.status, 503);
    await screenshot(page, "11-ocr-error-retry.png");
    return text;
  });
  await must("Retry creates a fresh worker, succeeds, restores Select mode and exact Copy all", async () => {
    await page.locator('[data-its-action="retry"]').click();
    await waitTerminal(page, 45000);
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-status"), "ready");
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-mode"), "select");
    assert.equal(await page.locator(".dsh-its-token").count(), 46);
    await page.locator('[data-its-action="copy-all"]').click();
    await page.waitForTimeout(220);
    assert.equal(await readClipboard(page), expected("demo_screenshot.png"));
    assert.ok(flaky.requests.some((entry) => entry.status === 200 && entry.url.includes("/flaky-assets/runtime/worker.min.js")));
    await screenshot(page, "12-retry-recovered.png");
    return "recovered on Retry";
  });
  await must("corrupt image bytes show decode error and disable OCR controls", async () => {
    await page.evaluate(() => window.__harness.loadBytes("broken.png", new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])));
    await page.waitForSelector('[data-its-viewer][data-its-state="failed"]', { timeout: 10000 });
    assert.equal(await page.locator('[data-its-action="select-text"]').isDisabled(), true);
    assert.equal(await page.locator('[data-its-action="copy-all"]').isDisabled(), true);
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-status"), "idle");
    const bodyText = await page.locator("[data-its-viewer]").innerText();
    assert.match(bodyText, /could not be displayed/i);
    await screenshot(page, "13-corrupt-image.png");
    return bodyText.split("\n").slice(-1)[0];
  });
  await contextD.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// E. Stale result cancellation and duplicate-click guard under slow assets
// ─────────────────────────────────────────────────────────────────────────────
await group("Stale-result cancellation and busy guard", async () => {
  const slow = await startHarnessServer({ assetDelayMs: 350 });
  extraServers.push(slow);
  const contextE = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await contextE.grantPermissions(["clipboard-read", "clipboard-write"], { origin: slow.origin });
  let page, collector;
  await must("busy button is disabled and second click starts no duplicate worker", async () => {
    ({ page, collector } = await newHarnessPage(contextE, slow.origin, {
      fixture: "demo_screenshot.png",
      allowedConsole: [/Failed to load resource/, /ERR_ABORTED/i],
    }));
    await page.locator('[data-its-action="select-text"]').click();
    await page.waitForFunction(() => document.querySelector("[data-its-viewer]")?.dataset.itsOcrStatus === "preparing", null, { timeout: 5000 });
    assert.equal(await page.locator('[data-its-action="select-text"]').isDisabled(), true);
    const progressText = await page.locator("[data-its-status]").innerText();
    assert.match(progressText, /Preparing OCR… \d+%|Recognizing… \d+%/);
    await page.evaluate(() => document.querySelector('[data-its-action="select-text"]').click());
    await page.waitForTimeout(450);
    assert.equal(slow.requests.filter((entry) => entry.url.includes("/runtime/worker.min.js")).length, 1);
    return progressText;
  });
  await must("switching images cancels old work so stale OCR never overwrites the new idle image", async () => {
    await page.evaluate(() => window.__harness.loadFixture("zh_paragraph.png"));
    await waitImageReady(page, "zh_paragraph.png");
    await page.waitForFunction(() => document.querySelector("[data-its-viewer]")?.dataset.itsOcrStatus === "idle");
    assert.equal(await page.locator(".dsh-its-token").count(), 0);
    await sleep(1100);
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-status"), "idle", "late old result stayed discarded");
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-mode"), "browse");
    assert.equal(await page.locator(".dsh-its-token").count(), 0);
    const rows = await readIdbRecords(page);
    assert.equal(rows.length, 0, "cancelled demo image was never cached under the new image");
    return "old OCR discarded; new image idle";
  });
  await must("new image can then be recognized cleanly and stores only its own text", async () => {
    await page.locator('[data-its-action="select-text"]').click();
    await waitTerminal(page, 60000);
    const stored = await waitStoredResult(page, "zh_paragraph.png");
    assert.equal(stored.result.source.width, 1040);
    assert.equal(stored.result.source.height, 310);
    assert.ok(stored.result.text.startsWith("离线识别，保护隐私。"));
    assert.ok(!stored.result.text.includes("Image Text Select"));
    const rows = await readIdbRecords(page);
    assert.equal(rows.filter((row) => row.result.source.width === 1180).length, 0);
    assert.equal(rows.filter((row) => row.result.source.width === 1040 && row.result.source.height === 310).length, 1);
    await screenshot(page, "14-after-stale-cancel.png");
    assert.deepEqual(collector.pageErrors, [], "no uncaught page errors during cancellation");
    return { actual: stored.result.text, records: rows.length };
  });
  await contextE.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// F. Mobile-emulated layout and touch tap workflow
// ─────────────────────────────────────────────────────────────────────────────
await group("Mobile emulation", async () => {
  const contextF = await browser.newContext({
    viewport: { width: 390, height: 844 },
    screen: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  await contextF.grantPermissions(["clipboard-read", "clipboard-write"], { origin: main.origin });
  let page, collector;
  await must("390×844 touch emulation: toolbar fits, targets are tappable, Select and Copy all work", async () => {
    main.resetRequests();
    ({ page, collector } = await newHarnessPage(contextF, main.origin, { fixture: "demo_chinese.png", lang: "zh" }));
    const layout390 = await page.evaluate(() => {
      const width = window.innerWidth;
      const bar = document.querySelector(".dsh-its-ocrbar").getBoundingClientRect();
      const buttons = [...document.querySelectorAll(".dsh-its-ocrbar .dsh-its-btn")].map((button) => {
        const r = button.getBoundingClientRect();
        return { text: button.innerText.trim(), left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
      });
      return { width, innerHeight: window.innerHeight, scrollWidth: document.documentElement.scrollWidth, bar: { left: bar.left, right: bar.right, width: bar.width, height: bar.height }, buttons };
    });
    assert.equal(layout390.width, 390);
    assert.ok(layout390.scrollWidth <= layout390.width + 1, "no horizontal page overflow");
    assert.ok(layout390.bar.left >= 0 && layout390.bar.right <= layout390.width + 0.5, "OCR bar fits viewport");
    for (const button of layout390.buttons) {
      assert.ok(button.left >= 0 && button.right <= layout390.width + 0.5, `${button.text} fits`);
      assert.ok(button.height >= 36, `${button.text} touch height ${button.height}`);
      assert.ok(button.width > 30);
    }
    await page.locator('[data-its-action="select-text"]').tap();
    await waitTerminal(page, 45000);
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-status"), "ready");
    assert.equal(await page.locator("[data-its-viewer]").getAttribute("data-its-ocr-mode"), "select");
    const after = await page.evaluate(() => {
      const bars = [...document.querySelectorAll(".dsh-its-ocrbar, .dsh-ip-toolbar")].map((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, rect: el.getBoundingClientRect().toJSON() }));
      return { scrollWidth: document.documentElement.scrollWidth, width: window.innerWidth, bars };
    });
    assert.ok(after.scrollWidth <= after.width + 1);
    for (const bar of after.bars) {
      assert.ok(bar.scrollWidth <= bar.clientWidth + 1, `toolbar overflow ${JSON.stringify(bar)}`);
      assert.ok(bar.rect.left >= -0.5 && bar.rect.right <= after.width + 0.5);
    }
    await page.locator('[data-its-action="copy-all"]').tap();
    await page.waitForTimeout(240);
    assert.equal(await readClipboard(page), expected("demo_chinese.png"));
    const stored = await waitStoredResult(page, "demo_chinese.png");
    assert.equal(stored.result.text, expected("demo_chinese.png"));
    assertNoUnexpectedConsole(collector);
    return { layout390, after };
  });
  await must("390×844 emulated selection highlight renders; 360×800 viewport remains overflow-free", async () => {
    const tokens = await getTokens(page);
    const line = tokens.filter((token) => token.line === "l1");
    await dragTokenRange(page, line[0], line[line.length - 1]);
    assert.equal(await copyShortcut(page), expected("demo_chinese.png").split("\n")[1]);
    await screenshot(page, "15-mobile-390-chinese-selection.png");
    await page.setViewportSize({ width: 360, height: 800 });
    await page.waitForTimeout(250);
    const layout360 = await page.evaluate(() => {
      const bar = document.querySelector(".dsh-its-ocrbar").getBoundingClientRect();
      const buttons = [...document.querySelectorAll(".dsh-its-ocrbar .dsh-its-btn")].map((button) => {
        const r = button.getBoundingClientRect();
        return { text: button.innerText.trim(), left: r.left, right: r.right, height: r.height };
      });
      const toolbars = [...document.querySelectorAll(".dsh-its-ocrbar, .dsh-ip-toolbar")].map((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, right: el.getBoundingClientRect().right, left: el.getBoundingClientRect().left }));
      return { width: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, bar: { left: bar.left, right: bar.right, width: bar.width }, buttons, toolbars };
    });
    assert.equal(layout360.width, 360);
    assert.ok(layout360.scrollWidth <= layout360.width + 1);
    for (const button of layout360.buttons) {
      assert.ok(button.left >= 0 && button.right <= layout360.width + 0.5, `${button.text} fits at 360`);
      assert.ok(button.height >= 36);
    }
    for (const bar of layout360.toolbars) assert.ok(bar.scrollWidth <= bar.clientWidth + 1, JSON.stringify(bar));
    await screenshot(page, "16-mobile-360-layout.png");
    return layout360;
  });
  await contextF.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// G. File-preservation and global report
// ─────────────────────────────────────────────────────────────────────────────
await must("fixture bytes on disk are unchanged by viewer/OCR operations", async () => {
  assert.equal(sha256File(path.join(FIXTURES, "demo_screenshot.png")), demoHashBefore);
  assert.equal(sha256File(path.join(FIXTURES, "demo_chinese.png")), chineseHashBefore);
  return { demo: demoHashBefore, chinese: chineseHashBefore };
});
await browser.close();
await main.close();
for (const server of extraServers) await server.close();
report.finishedAt = new Date().toISOString();
report.ok = failedGroups === 0 && report.tests.every((test) => test.ok);
report.failedGroups = failedGroups;
report.summary = { total: report.tests.length, passed: report.tests.filter((t) => t.ok).length, failed: report.tests.filter((t) => !t.ok).length };
writeFileSync(path.join(RESULTS, "browser-e2e.json"), JSON.stringify(report, null, 2) + "\n");
console.log(`\n${report.summary.passed}/${report.summary.total} checks passed; failed groups: ${failedGroups}`);
console.log(`Report: test-results/browser-e2e.json`);
if (!report.ok) process.exitCode = 1;
