#!/usr/bin/env node
/**
 * Browser E2E for local missing-language detection and opt-out offers.
 *
 * Uses real Edge, the built plugin bundle/host responders, real bundled OSD +
 * multilingual Tesseract fixtures, pinned model bytes for Japanese/Korean/
 * Russian served by a deterministic CDN emulator, and DSH's shared Toast
 * prop contract mounted in a body portal.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { startHarnessServer } from "./harness-server.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const EVIDENCE = path.join(ROOT, "evidence", "browser-language-offers");
const RESULTS = path.join(ROOT, "test-results", "e2e-language-offers");
const CACHES = path.join(RESULTS, "host-caches");
const MODELS = {
  jpn: { sha: "2b63ebfbf1484de4a08ce53b29ef98a1c17658a93cbd38acb665d7d316d0be88", bytes: 2030256 },
  kor: { sha: "78c21276ab14c9bb734d83be1055d9fe5469a4e7e977c51ad385be5737e61126", bytes: 1572336 },
  rus: { sha: "f51f5edc992249ff9b70a227b22f242dfa47b2b1bbc7ae0ea74908640c101f6a", bytes: 2679598 },
};

rmSync(EVIDENCE, { recursive: true, force: true });
rmSync(RESULTS, { recursive: true, force: true });
mkdirSync(EVIDENCE, { recursive: true });
mkdirSync(CACHES, { recursive: true });

const summary = {
  environment: "Edge headless + real built client/host + real OSD/OCR Tesseract workers + stock DOM replica",
  checks: [],
  observations: {},
};
let passed = 0;
function ok(name, detail = "") {
  passed += 1;
  summary.checks.push({ name, detail });
  console.log(`PASS ${passed} ${name}${detail ? " — " + detail : ""}`);
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const harnesses = new Set();
const closedHarnesses = new WeakSet();
const contexts = new Set();

async function startScenario(name, options = {}) {
  const cacheDir = options.cacheDir ?? path.join(CACHES, name);
  if (!options.keepCache) rmSync(cacheDir, { recursive: true, force: true });
  mkdirSync(cacheDir, { recursive: true });
  const h = await startHarnessServer({
    languageCacheDir: cacheDir,
    languageChunkDelayMs: options.chunkDelayMs ?? 35,
    languageMode: options.mode ?? "normal",
  });
  harnesses.add(h);
  return { harness: h, cacheDir };
}

async function closeHarness(h) {
  if (!h || closedHarnesses.has(h)) return;
  closedHarnesses.add(h);
  harnesses.delete(h);
  await h.close().catch(() => {});
}

async function setMode(h, mode) {
  const response = await fetch(`${h.origin}/__lang-mode?mode=${mode}`, { method: "POST" });
  assert.equal(response.status, 200);
}

async function upstreamInfo(h) {
  return (await fetch(`${h.origin}/__lang-info`)).json();
}

async function hostStatus(h) {
  const response = await fetch(`${h.origin}/_dsh-image-text-select/languages/status`, { cache: "no-store" });
  assert.equal(response.status, 200);
  return response.json();
}

function persistedState(cacheDir) {
  return JSON.parse(readFileSync(path.join(cacheDir, "state.json"), "utf8"));
}

async function newPage() {
  const context = await browser.newContext({ viewport: { width: 1480, height: 1040 }, deviceScaleFactor: 1 });
  contexts.add(context);
  const page = await context.newPage();
  page.on("pageerror", (error) => console.log("PAGEERROR", String(error)));
  page.on("console", (message) => {
    if (message.type() === "error" && !/Parameter not found/.test(message.text())) {
      console.log("CONSOLE ERROR", message.text());
    }
  });
  return { context, page };
}

async function closePage(context) {
  if (!context) return;
  contexts.delete(context);
  await context.close().catch(() => {});
}

async function gotoHarness(target, h, fixture, { lang = "en" } = {}) {
  let registered = false;
  const base = `${h.origin}/harness.html?fixture=${encodeURIComponent(fixture)}&plugin=1${lang === "zh" ? "&lang=zh" : ""}`;
  for (let attempt = 0; attempt < 12 && !registered; attempt += 1) {
    const url = attempt === 0 ? base : `${base}&harnessLoadAttempt=${attempt}`;
    await target.goto(url, { waitUntil: "load", timeout: 20_000 }).catch(() => {});
    registered = await target.evaluate(() =>
      Boolean(window.__itsRegistration && window.React && window.ReactDOM && window.__harness),
    ).catch(() => false);
    if (!registered) await target.waitForTimeout(200);
  }
  assert.equal(registered, true, "plugin bundle loaded in harness");
  await target.waitForFunction(() => Boolean(window.__harness?.initialReady), null, { timeout: 30_000 });
  await target.evaluate(() => window.__harness.initialReady);
  await target.waitForFunction(
    () => Boolean(window.__harness?.enhancer && window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__),
    null,
    { timeout: 20_000 },
  );
}

async function openManagement(page) {
  await page.evaluate(() => window.__harness.openManagement());
  await page.waitForSelector('[data-dsh-its-language-manager="true"][data-language-loaded="true"]', { timeout: 20_000 });
}

async function loadFixture(page, name) {
  await page.evaluate((fixture) => window.__harness.loadFixture(fixture), name);
}

async function waitOcrSettled(page, timeout = 90_000) {
  await page.waitForFunction(() => {
    const viewer = window.__harness.current();
    return Boolean(
      viewer &&
      ["ready", "empty"].includes(viewer.surface.dataset.dshItsOcrStatus),
    );
  }, null, { timeout });
}

async function waitLanguageReady(page, expected, minimumChanges = 0, timeout = 120_000) {
  await page.waitForFunction(({ expected, minimumChanges }) => {
    const diagnostic = window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__;
    const viewer = window.__harness.current();
    return Boolean(
      diagnostic &&
      diagnostic.languageChanges >= minimumChanges &&
      diagnostic.activeLanguages.join("+") === expected &&
      viewer &&
      ["ready", "empty"].includes(viewer.surface.dataset.dshItsOcrStatus),
    );
  }, { expected, minimumChanges }, { timeout });
}

const diagnostics = (page) => page.evaluate(() => ({ ...window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__ }));
const toast = (page) => page.locator('[data-harness-toast="true"]');
async function waitToast(page, timeout = 45_000) {
  const locator = toast(page);
  await locator.waitFor({ state: "visible", timeout });
  return locator;
}
async function waitToastGone(page) {
  await page.waitForFunction(() => !document.querySelector('[data-harness-toast="true"]'), null, { timeout: 5_000 });
}
async function rowState(page, code, state, timeout = 20_000) {
  await page.waitForFunction(({ code, state }) => {
    return document.querySelector(`[data-language-code="${code}"]`)?.dataset.languageState === state;
  }, { code, state }, { timeout });
}
const offerCheckbox = (page) => page.locator('[data-its-offer-missing-packs="true"]');
const autoCheckbox = (page) => page.locator('[data-its-auto-download-detected="true"]');
const activateCheckbox = (page) => page.locator('[data-its-activate-after-download="true"]');

async function cacheRecords(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("dsh-image-text-select", 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("ocr-results")) {
          request.result.createObjectStore("ocr-results", { keyPath: "key" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction("ocr-results", "readonly");
      const rows = await new Promise((resolve, reject) => {
        const request = tx.objectStore("ocr-results").getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return rows.map((row) => ({
        key: row.key,
        languages: row.result.languages,
        fingerprint: row.result.languageFingerprint,
        text: row.result.text,
        sourceHash: row.result.source.hash,
      }));
    } finally {
      db.close();
    }
  });
}

async function waitCacheLanguages(page, expected, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const records = await cacheRecords(page);
    const match = records.find((record) => record.languages.join("+") === expected);
    if (match) return match;
    if (Date.now() > deadline) throw new Error(`No cache record for languages ${expected}`);
    await delay(50);
  }
}

async function acceptOfferAndWait(page, code, fixture, expectedLanguages) {
  const offer = await waitToast(page);
  const before = await diagnostics(page);
  const label = { jpn: "Japanese", kor: "Korean", rus: "Russian" }[code];
  const text = await offer.textContent();
  assert.match(text, new RegExp(`Looks like ${label} \\(an automatic guess\\)`));
  assert.match(text, new RegExp(`add ${label} to OCR`));
  const size = { jpn: "1.9 MB", kor: "1.5 MB", rus: "2.6 MB" }[code];
  assert.ok(text.includes(size), `offer copy includes expected pack size ${size}`);
  assert.ok(text.includes("Download & activate"));
  assert.ok(text.includes("Not now"));
  assert.ok(text.includes(`Don't ask again for ${label}`));
  await offer.getByRole("button", { name: "Download & activate" }).click();
  await waitToastGone(page);
  await rowState(page, code, "installed", 40_000);
  await waitLanguageReady(page, expectedLanguages, before.languageChanges + 1, 120_000);
  const cache = await waitCacheLanguages(page, expectedLanguages);
  const after = await diagnostics(page);
  assert.ok(after.recognitionsStarted > before.recognitionsStarted, `${code}: visible image re-recognized with activated pack`);
  assert.equal(after.controllersCreated, before.controllersCreated, `${code}: existing controller handles the transition`);
  return { cache, before, after };
}

try {
  // ---------------------------------------------------------------------------
  // 1. Default Ask, immediate opt-out withdrawal, and zero detection/requests.
  // ---------------------------------------------------------------------------
  {
    const { harness, cacheDir } = await startScenario("opt-out");
    const { context, page } = await newPage();
    try {
      await gotoHarness(page, harness, "japanese_paragraph.png");
      await openManagement(page);
      assert.equal(await offerCheckbox(page).isChecked(), true, "fresh Ask default is checked");
      assert.equal(await autoCheckbox(page).isChecked(), false, "fresh auto tick is unchecked");
      assert.equal(await autoCheckbox(page).isDisabled(), false, "auto tick is enabled while Ask is enabled");
      assert.equal(await activateCheckbox(page).isChecked(), true);
      let status = await hostStatus(harness);
      assert.equal(status.offerMissingLanguagePacks, true);
      assert.equal(status.autoDownloadDetected, false);
      assert.deepEqual(status.declinedLanguageOffers, []);
      assert.deepEqual(status.active, ["eng", "chi_sim"]);
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 0);
      ok("fresh Settings shows opt-out Ask checked by default and silent auto unchecked", "offers=true auto=false declined=[] active=eng+chi_sim");

      const offer = await waitToast(page);
      assert.equal(await toast(page).count(), 1, "exactly one Toast is visible");
      const toastText = await offer.textContent();
      assert.match(toastText, /Looks like Japanese \(an automatic guess\)/);
      assert.match(toastText, /Download & activate/);
      assert.match(toastText, /Not now/);
      assert.match(toastText, /Don't ask again for Japanese/);
      assert.match(toastText, /add Japanese to OCR/);
      assert.equal(await page.locator('[data-document-zoom-frame] [data-harness-toast]').count(), 0, "Toast is body-portaled, never inside the stock viewer DOM");
      assert.deepEqual(
        await page.locator("[data-document-zoom-frame] button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") || button.textContent.trim())),
        ["Zoom out", "Choose zoom", "Zoom in"],
      );
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 0, "opening/detecting an offer makes no upstream model request");
      status = await hostStatus(harness);
      assert.deepEqual(status.active, ["eng", "chi_sim"]);
      assert.equal(status.jobs.jpn, undefined);
      const osdRequests = harness.requests.filter((request) => /assets\/lang\/osd\.traineddata\.gz/.test(request.url || ""));
      const legacyCoreRequests = harness.requests.filter((request) => /assets\/runtime\/tesseract-core-(relaxedsimd|simd)?\.wasm\.js/.test(request.url || ""));
      assert.ok(osdRequests.some((request) => request.status === 200), "OSD asset fetched from the authenticated immutable asset route");
      assert.ok(legacyCoreRequests.some((request) => request.status === 200), "Legacy core asset fetched for worker.detect()");
      await page.screenshot({ path: path.join(EVIDENCE, "01-default-ask-single-toast.png") });
      ok("default Ask shows exactly one real Toast with guess/activation/actions and zero model requests", "OSD + Legacy core assets served locally with 200");

      const beforeOptOut = await diagnostics(page);
      await offerCheckbox(page).click();
      await page.waitForFunction(() => !document.querySelector('[data-its-offer-missing-packs="true"]')?.checked && !document.querySelector('[data-its-offer-missing-packs="true"]')?.disabled, null, { timeout: 8000 });
      await waitToastGone(page);
      assert.equal(await autoCheckbox(page).isDisabled(), true, "auto tick becomes disabled when Ask is off");
      status = await hostStatus(harness);
      assert.equal(status.offerMissingLanguagePacks, false);
      assert.deepEqual(status.active, ["eng", "chi_sim"], "opt-out changes no active languages");
      assert.deepEqual((await hostStatus(harness)).catalog.filter((entry) => entry.installed).map((entry) => entry.code), ["eng", "chi_sim"]);
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 0);
      await page.screenshot({ path: path.join(EVIDENCE, "02-opt-out-withdraws-toast.png") });
      ok("unchecking Ask immediately withdraws the showing offer and leaves packs/active untouched", "offers=false; active=eng+chi_sim; auto tick disabled");

      for (const fixture of ["korean_paragraph.png", "russian_paragraph.png"]) {
        await loadFixture(page, fixture);
        await waitOcrSettled(page);
        await delay(900);
        assert.equal(await toast(page).count(), 0, `${fixture}: no offer after opt-out`);
      }
      const afterOptOut = await diagnostics(page);
      assert.equal(afterOptOut.detectionsStarted, beforeOptOut.detectionsStarted, "opt-out prevents new OSD runs");
      assert.equal(afterOptOut.offersShown, beforeOptOut.offersShown);
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 0);
      ok("with opt-out persisted, Japanese/Korean/Russian fixtures trigger zero further detections, offers, or requests");

      // A fresh renderer context with the same persisted opt-out: zero detection from the start.
      await closePage(context);
      const fresh = await newPage();
      try {
        await gotoHarness(fresh.page, harness, "japanese_paragraph.png");
        await openManagement(fresh.page);
        assert.equal(await offerCheckbox(fresh.page).isChecked(), false);
        assert.equal(await autoCheckbox(fresh.page).isDisabled(), true);
        for (const fixture of ["japanese_paragraph.png", "korean_paragraph.png", "russian_paragraph.png"]) {
          if (fixture !== "japanese_paragraph.png") await loadFixture(fresh.page, fixture);
          await waitOcrSettled(fresh.page);
          await delay(700);
          assert.equal(await toast(fresh.page).count(), 0);
        }
        const freshDiag = await diagnostics(fresh.page);
        assert.equal(freshDiag.detectionsStarted, 0, "no OSD worker starts while opt-out is persisted");
        assert.equal(freshDiag.offersShown, 0);
        assert.equal((await upstreamInfo(harness)).upstreamRequests, 0);
        await fresh.page.screenshot({ path: path.join(EVIDENCE, "03-opt-out-fresh-context-zero-detection.png") });
        ok("persisted opt-out survives renderer reload: zero OSD runs, offers, or model requests for all three fixtures", JSON.stringify({ detectionsStarted: freshDiag.detectionsStarted, offersShown: freshDiag.offersShown }));
      } finally {
        await closePage(fresh.context);
      }
    } finally {
      await closePage(context);
      await closeHarness(harness);
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Not now: no request, no repeat in-session.
  // ---------------------------------------------------------------------------
  {
    const { harness } = await startScenario("not-now");
    const { context, page } = await newPage();
    try {
      await gotoHarness(page, harness, "japanese_paragraph.png");
      const offer = await waitToast(page);
      await offer.getByRole("button", { name: "Not now" }).click();
      await waitToastGone(page);
      let status = await hostStatus(harness);
      assert.equal(status.offerMissingLanguagePacks, true);
      assert.deepEqual(status.declinedLanguageOffers, []);
      assert.deepEqual(status.active, ["eng", "chi_sim"]);
      assert.equal(status.jobs.jpn, undefined);
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 0);
      const afterNotNow = await diagnostics(page);
      assert.equal(afterNotNow.offersSnoozed, 1);
      assert.equal(afterNotNow.offersShown, 1);
      assert.equal(afterNotNow.offersDeclined, 0);
      await page.screenshot({ path: path.join(EVIDENCE, "04-not-now.png") });
      ok("Not now dismisses without downloading or persisting a decline", "active unchanged; declined=[]; upstream=0");

      await loadFixture(page, "japanese_paragraph.png");
      await waitOcrSettled(page);
      await delay(900);
      assert.equal(await toast(page).count(), 0, "same code does not re-offer in the session");
      const afterReloadImage = await diagnostics(page);
      assert.equal(afterReloadImage.offersShown, 1, "no second Toast for the same code in-session");
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 0);
      assert.ok(afterReloadImage.detectionCacheHits >= 1, "decision/detection cache prevents repeated OSD work");
      ok("Not now does not repeat in-session when the same image is shown again", JSON.stringify({ offersShown: afterReloadImage.offersShown, detectionCacheHits: afterReloadImage.detectionCacheHits }));
    } finally {
      await closePage(context);
      await closeHarness(harness);
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Don't ask again persists and manual Download still works.
  // ---------------------------------------------------------------------------
  {
    const { harness, cacheDir } = await startScenario("decline");
    const { context, page } = await newPage();
    try {
      await gotoHarness(page, harness, "japanese_paragraph.png");
      const offer = await waitToast(page);
      await offer.getByRole("button", { name: "Don't ask again for Japanese" }).click();
      await waitToastGone(page);
      await page.waitForFunction(async () => true);
      let status = await hostStatus(harness);
      for (let attempt = 0; attempt < 40 && !status.declinedLanguageOffers.includes("jpn"); attempt += 1) {
        await delay(100);
        status = await hostStatus(harness);
      }
      assert.deepEqual(status.declinedLanguageOffers, ["jpn"]);
      assert.deepEqual(status.active, ["eng", "chi_sim"]);
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 0);
      assert.deepEqual(persistedState(cacheDir).declinedLanguageOffers, ["jpn"]);
      await page.screenshot({ path: path.join(EVIDENCE, "05-decline-japanese.png") });
      ok("Don't ask again persists jpn in declinedLanguageOffers without downloading or activating", "declined=[jpn]; upstream=0");

      await gotoHarness(page, harness, "japanese_paragraph.png");
      await waitOcrSettled(page);
      await delay(1200);
      assert.equal(await toast(page).count(), 0, "declined code is not offered in a later renderer session");
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 0);
      assert.deepEqual((await hostStatus(harness)).declinedLanguageOffers, ["jpn"]);
      ok("declined Japanese stays suppressed after renderer reload/next session", "declined=[jpn]; no second offer");

      await openManagement(page);
      await page.locator('[data-language-code="jpn"]').getByRole("button", { name: "Download" }).click();
      await rowState(page, "jpn", "installed", 40_000);
      await waitLanguageReady(page, "eng+chi_sim+jpn", 1, 120_000);
      status = await hostStatus(harness);
      assert.deepEqual(status.active, ["eng", "chi_sim", "jpn"]);
      assert.deepEqual(status.declinedLanguageOffers, ["jpn"], "manual install keeps the permanent suppression");
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 1);
      await page.screenshot({ path: path.join(EVIDENCE, "06-manual-download-still-works-after-decline.png") });
      ok("manual Download button still works for a declined pack and preserves declinedLanguageOffers", "manual jpn install/activate succeeded; declined still [jpn]");
    } finally {
      await closePage(context);
      await closeHarness(harness);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Japanese accept: one-shot activation overrides manual activateAfterDownload=false,
  //    real pipeline download, re-OCR, reload, then full host restart offline.
  // ---------------------------------------------------------------------------
  {
    const { harness, cacheDir } = await startScenario("accept-japanese");
    let context = null;
    try {
      const opened = await newPage();
      context = opened.context;
      const page = opened.page;
      await gotoHarness(page, harness, "en_paragraph.png");
      await openManagement(page);
      await waitOcrSettled(page);
      await delay(400);
      let diag = await diagnostics(page);
      assert.equal(diag.detectionsStarted, 0, "clean English eng+chi_sim image pays no OSD cost");
      assert.equal(await toast(page).count(), 0);
      ok("clean eng+chi_sim image performs zero language detection", JSON.stringify({ detectionsStarted: diag.detectionsStarted, offersShown: diag.offersShown }));

      await activateCheckbox(page).click();
      await page.waitForFunction(() => {
        const box = document.querySelector('[data-its-activate-after-download="true"]');
        return box && !box.checked && !box.disabled;
      }, null, { timeout: 8000 });
      assert.equal((await hostStatus(harness)).activateAfterDownload, false);

      await loadFixture(page, "japanese_paragraph.png");
      const before = await diagnostics(page);
      const offer = await waitToast(page);
      await page.screenshot({ path: path.join(EVIDENCE, "07-japanese-offer.png") });
      await offer.getByRole("button", { name: "Download & activate" }).click();
      await waitToastGone(page);
      await rowState(page, "jpn", "installed", 40_000);
      await waitLanguageReady(page, "eng+chi_sim+jpn", before.languageChanges + 1, 120_000);
      const cache = await waitCacheLanguages(page, "eng+chi_sim+jpn");
      const after = await diagnostics(page);
      assert.ok(after.recognitionsStarted > before.recognitionsStarted, "displayed Japanese image re-OCRed after activation");
      assert.equal(after.controllersCreated, before.controllersCreated);
      assert.notEqual(cache.key, "");
      assert.match(cache.fingerprint, /^eng@4\.0\.0_best_int#[0-9a-f]{64}\+chi_sim@4\.0\.0_best_int#[0-9a-f]{64}\+jpn@4\.0\.0_best_int#2b63ebfb/);
      const overlay = await page.evaluate(() => document.querySelector("[data-its-overlay]")?.textContent || "");
      assert.match(overlay, /日本語|認識|言語|設定/);
      assert.equal(await page.locator('[data-active-language="jpn"] input[type="checkbox"]').isChecked(), true);
      let status = await hostStatus(harness);
      assert.equal(status.activateAfterDownload, false, "manual activation preference remains off");
      assert.deepEqual(status.active, ["eng", "chi_sim", "jpn"], "offer accept activates one-shot despite manual setting off");
      assert.equal(status.catalog.find((entry) => entry.code === "jpn").installed, true);
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 1);
      const modelFile = path.join(cacheDir, "packs", "jpn", MODELS.jpn.sha, "jpn.traineddata.gz");
      const modelBytes = readFileSync(modelFile);
      assert.equal(modelBytes.length, MODELS.jpn.bytes);
      assert.equal(createHash("sha256").update(modelBytes).digest("hex"), MODELS.jpn.sha);
      assert.equal(await toast(page).count(), 0);
      await page.screenshot({ path: path.join(EVIDENCE, "08-japanese-downloaded-activated-rerun.png") });
      ok("accepting Japanese downloads via the real verified pipeline, activates one-shot with manual setting off, and re-OCRs the visible image", `${MODELS.jpn.bytes} bytes sha256=${MODELS.jpn.sha.slice(0, 12)}…`);

      // Renderer reload, then switch host offline: pack persists and no fresh offer appears.
      await setMode(harness, "offline");
      await gotoHarness(page, harness, "japanese_paragraph.png");
      await waitLanguageReady(page, "eng+chi_sim+jpn", 0, 120_000);
      await delay(700);
      assert.equal(await toast(page).count(), 0, "no second offer after reload");
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 1);
      ok("no second Japanese offer after renderer reload; persisted active set is reused", "active=eng+chi_sim+jpn; upstream still 1");
      await closePage(context);
      context = null;
      await closeHarness(harness);

      // Full host restart on the same durable cache + a fresh browser context with empty IndexedDB, offline.
      const restarted = await startScenario("accept-japanese", { cacheDir, keepCache: true, mode: "offline" });
      const cold = await newPage();
      context = cold.context;
      try {
        await gotoHarness(cold.page, restarted.harness, "japanese_paragraph.png");
        await waitLanguageReady(cold.page, "eng+chi_sim+jpn", 0, 120_000);
        const coldDiag = await diagnostics(cold.page);
        assert.equal(coldDiag.recognitionsStarted, 1, "cold offline restart recognizes once");
        assert.equal(coldDiag.cacheHits, 0, "fresh browser context has an empty normalized cache");
        assert.equal(coldDiag.detectionsStarted, 0, "installed+active Japanese needs no detection");
        assert.equal(await toast(cold.page).count(), 0, "no second offer after host restart");
        assert.equal((await upstreamInfo(restarted.harness)).upstreamRequests, 0, "offline restart uses the durable installed pack");
        const coldOverlay = await cold.page.evaluate(() => document.querySelector("[data-its-overlay]")?.textContent || "");
        assert.match(coldOverlay, /日本語|認識|言語|設定/);
        const restartedStatus = await hostStatus(restarted.harness);
        assert.deepEqual(restartedStatus.active, ["eng", "chi_sim", "jpn"]);
        assert.equal(restartedStatus.activateAfterDownload, false);
        assert.equal(restartedStatus.catalog.find((entry) => entry.code === "jpn").installed, true);
        await cold.page.screenshot({ path: path.join(EVIDENCE, "09-japanese-persisted-after-host-restart-offline.png") });
        summary.observations.japaneseColdRestart = {
          recognitionsStarted: coldDiag.recognitionsStarted,
          cacheHits: coldDiag.cacheHits,
          upstreamRequests: 0,
          active: restartedStatus.active,
        };
        ok("after full host restart + fresh browser context offline, Japanese stays active, OCR works, and no offer or re-download occurs", JSON.stringify({ recognitionsStarted: coldDiag.recognitionsStarted, upstreamRequests: 0 }));
      } finally {
        await closePage(cold.context);
      }
      await closeHarness(restarted.harness);
    } finally {
      if (context) await closePage(context);
      await closeHarness(harness);
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Korean and Russian accept + activation + reload persistence.
  // ---------------------------------------------------------------------------
  for (const scenario of [
    { code: "kor", fixture: "korean_paragraph.png", languages: "eng+chi_sim+kor", overlay: /한국어|인식|언어|설정/, shaStart: "78c21276" },
    { code: "rus", fixture: "russian_paragraph.png", languages: "eng+chi_sim+rus", overlay: /Русский|распозна|текст|настрой/, shaStart: "f51f5edc" },
  ]) {
    const { harness, cacheDir } = await startScenario(`accept-${scenario.code}`);
    const { context, page } = await newPage();
    try {
      await gotoHarness(page, harness, scenario.fixture);
      await openManagement(page);
      const { cache } = await acceptOfferAndWait(page, scenario.code, scenario.fixture, scenario.languages);
      assert.match(cache.fingerprint, new RegExp(`${scenario.code}@4\\.0\\.0_best_int#${scenario.shaStart}`));
      const overlay = await page.evaluate(() => document.querySelector("[data-its-overlay]")?.textContent || "");
      assert.match(overlay, scenario.overlay);
      assert.equal(await page.locator(`[data-active-language="${scenario.code}"] input[type="checkbox"]`).isChecked(), true);
      const status = await hostStatus(harness);
      assert.equal(status.catalog.find((entry) => entry.code === scenario.code).installed, true);
      assert.ok(status.active.includes(scenario.code));
      assert.equal(status.activateAfterDownload, true);
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 1);
      const modelFile = path.join(cacheDir, "packs", scenario.code, MODELS[scenario.code].sha, `${scenario.code}.traineddata.gz`);
      assert.equal(readFileSync(modelFile).length, MODELS[scenario.code].bytes);
      assert.equal(await toast(page).count(), 0);
      await page.screenshot({ path: path.join(EVIDENCE, `10-${scenario.code}-activated-rerun.png`) });
      ok(`${scenario.code}: offer accept downloads through the real pipeline, atomically activates, and re-OCRs the displayed fixture`, `${MODELS[scenario.code].bytes} bytes; active=${status.active.join("+")}`);

      // Reload renderer offline in a fresh browser context (empty IndexedDB).
      await setMode(harness, "offline");
      await closePage(context);
      const fresh = await newPage();
      try {
        await gotoHarness(fresh.page, harness, scenario.fixture);
        await waitLanguageReady(fresh.page, scenario.languages, 0, 120_000);
        await delay(600);
        assert.equal(await toast(fresh.page).count(), 0, `${scenario.code}: no second offer after reload`);
        assert.equal((await upstreamInfo(harness)).upstreamRequests, 1, `${scenario.code}: offline reload makes no new model download`);
        const freshOverlay = await fresh.page.evaluate(() => document.querySelector("[data-its-overlay]")?.textContent || "");
        assert.match(freshOverlay, scenario.overlay);
        const freshStatus = await hostStatus(harness);
        assert.ok(freshStatus.active.includes(scenario.code));
        await fresh.page.screenshot({ path: path.join(EVIDENCE, `11-${scenario.code}-offline-after-reload.png`) });
        ok(`${scenario.code}: reload/offline persistence succeeds with no second offer and no re-download`, `active=${freshStatus.active.join("+")}; upstream still 1`);
      } finally {
        await closePage(fresh.context);
      }
      await closePage(context);
      await closeHarness(harness);
    } finally {
      await closePage(context);
      await closeHarness(harness);
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Failure path: error/Retry stays in Settings, never activates/loops.
  // ---------------------------------------------------------------------------
  {
    const { harness, cacheDir } = await startScenario("failure");
    const { context, page } = await newPage();
    try {
      await gotoHarness(page, harness, "japanese_paragraph.png");
      await openManagement(page);
      const offer = await waitToast(page);
      await setMode(harness, "fail");
      await offer.getByRole("button", { name: "Download & activate" }).click();
      await waitToastGone(page);
      await rowState(page, "jpn", "error", 20_000);
      const rowText = await page.locator('[data-language-code="jpn"]').textContent();
      assert.match(rowText, /Download failed/);
      assert.match(rowText, /server returned an error/);
      assert.equal(await page.locator('[data-language-code="jpn"]').getByRole("button", { name: "Retry" }).count(), 1);
      const status = await hostStatus(harness);
      assert.equal(status.catalog.find((entry) => entry.code === "jpn").installed, false);
      assert.deepEqual(status.active, ["eng", "chi_sim"]);
      assert.equal(existsSync(path.join(cacheDir, "packs", "jpn")), false);
      assert.deepEqual(await readdir(path.join(cacheDir, "tmp")), []);
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 1);
      await delay(1200);
      assert.equal(await toast(page).count(), 0, "failure never loops the offer");
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 1);
      await page.screenshot({ path: path.join(EVIDENCE, "12-failure-retry-settings.png") });
      ok("offer download failure shows error + Retry in Settings, never activates, and never loops offers", "installed=false active=eng+chi_sim upstream=1");
    } finally {
      await closePage(context);
      await closeHarness(harness);
    }
  }

  // ---------------------------------------------------------------------------
  // 7. Cancelled accept path leaves nothing installed or activated.
  // ---------------------------------------------------------------------------
  {
    const { harness, cacheDir } = await startScenario("cancel-accept", { mode: "slow" });
    const { context, page } = await newPage();
    try {
      await gotoHarness(page, harness, "japanese_paragraph.png");
      await openManagement(page);
      const offer = await waitToast(page);
      await offer.getByRole("button", { name: "Download & activate" }).click();
      await waitToastGone(page);
      await rowState(page, "jpn", "downloading", 15_000);
      await page.waitForFunction(() => {
        const row = document.querySelector('[data-language-code="jpn"]');
        const progress = row?.querySelector('[role="progressbar"]');
        return Number(progress?.getAttribute("aria-valuenow")) > 0;
      }, null, { timeout: 15_000 });
      await page.locator('[data-language-code="jpn"]').getByRole("button", { name: "Cancel" }).click();
      await rowState(page, "jpn", "not-installed", 20_000);
      let status = await hostStatus(harness);
      assert.equal(status.jobs.jpn, undefined);
      assert.equal(status.catalog.find((entry) => entry.code === "jpn").installed, false);
      assert.deepEqual(status.active, ["eng", "chi_sim"]);
      assert.equal(existsSync(path.join(cacheDir, "packs", "jpn")), false);
      assert.deepEqual(await readdir(path.join(cacheDir, "tmp")), []);
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 1);
      await delay(1000);
      assert.equal(await toast(page).count(), 0);
      await page.screenshot({ path: path.join(EVIDENCE, "13-cancelled-accept.png") });
      ok("cancelling an offer download cleans temp/pack, never activates, and does not re-offer", "job removed; active=eng+chi_sim; upstream=1");
    } finally {
      await closePage(context);
      await closeHarness(harness);
    }
  }

  // ---------------------------------------------------------------------------
  // 8. Optional auto mode: silent download/activation; unchecking cancels in-flight auto job.
  // ---------------------------------------------------------------------------
  {
    const { harness, cacheDir } = await startScenario("auto-success");
    const { context, page } = await newPage();
    try {
      await gotoHarness(page, harness, "en_paragraph.png");
      await openManagement(page);
      await waitOcrSettled(page);
      assert.equal(await autoCheckbox(page).isChecked(), false);
      await autoCheckbox(page).click();
      await page.waitForFunction(() => {
        const box = document.querySelector('[data-its-auto-download-detected="true"]');
        return box && box.checked && !box.disabled;
      }, null, { timeout: 5000 });
      assert.equal((await hostStatus(harness)).autoDownloadDetected, true);
      const before = await diagnostics(page);
      await loadFixture(page, "japanese_paragraph.png");
      await rowState(page, "jpn", "installed", 40_000);
      await waitLanguageReady(page, "eng+chi_sim+jpn", before.languageChanges + 1, 120_000);
      const after = await diagnostics(page);
      assert.equal(after.offersShown, 0, "silent auto mode never shows a Toast");
      assert.equal(after.autoDownloadsStarted, 1);
      assert.equal(await toast(page).count(), 0);
      const status = await hostStatus(harness);
      assert.deepEqual(status.active, ["eng", "chi_sim", "jpn"]);
      assert.equal(status.autoDownloadDetected, true);
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 1);
      assert.equal(existsSync(path.join(cacheDir, "packs", "jpn", MODELS.jpn.sha, "jpn.traineddata.gz")), true);
      await page.screenshot({ path: path.join(EVIDENCE, "14-auto-mode-silent-japanese.png") });
      ok("enabled silent auto mode downloads/activates without a pop-out and re-OCRs", "offersShown=0 autoDownloadsStarted=1 active=eng+chi_sim+jpn");
    } finally {
      await closePage(context);
      await closeHarness(harness);
    }
  }

  {
    const { harness, cacheDir } = await startScenario("auto-cancel", { mode: "slow" });
    const { context, page } = await newPage();
    try {
      await gotoHarness(page, harness, "en_paragraph.png");
      await openManagement(page);
      await waitOcrSettled(page);
      await autoCheckbox(page).click();
      await page.waitForFunction(() => {
        const box = document.querySelector('[data-its-auto-download-detected="true"]');
        return box && box.checked && !box.disabled;
      }, null, { timeout: 5000 });
      const before = await diagnostics(page);
      await loadFixture(page, "japanese_paragraph.png");
      await rowState(page, "jpn", "downloading", 20_000);
      await page.waitForFunction(() => {
        const row = document.querySelector('[data-language-code="jpn"]');
        const progress = row?.querySelector('[role="progressbar"]');
        return Number(progress?.getAttribute("aria-valuenow")) > 0;
      }, null, { timeout: 15_000 });
      await offerCheckbox(page).click();
      await page.waitForFunction(() => {
        const offer = document.querySelector('[data-its-offer-missing-packs="true"]');
        const auto = document.querySelector('[data-its-auto-download-detected="true"]');
        return offer && !offer.checked && !offer.disabled && auto && auto.disabled;
      }, null, { timeout: 8000 });
      await rowState(page, "jpn", "not-installed", 20_000);
      const after = await diagnostics(page);
      assert.equal(after.autoDownloadsStarted, before.autoDownloadsStarted + 1);
      assert.equal(after.offersShown, before.offersShown, "auto cancel path shows no pop-out");
      assert.equal(await toast(page).count(), 0);
      const status = await hostStatus(harness);
      assert.equal(status.offerMissingLanguagePacks, false);
      assert.equal(status.autoDownloadDetected, true, "unchecking Ask preserves the stored auto tick but disables it");
      assert.equal(status.jobs.jpn, undefined, "in-flight auto job was cancelled");
      assert.equal(status.catalog.find((entry) => entry.code === "jpn").installed, false);
      assert.deepEqual(status.active, ["eng", "chi_sim"]);
      assert.equal(existsSync(path.join(cacheDir, "packs", "jpn")), false);
      assert.deepEqual(await readdir(path.join(cacheDir, "tmp")), []);
      assert.equal((await upstreamInfo(harness)).upstreamRequests, 1);
      await page.screenshot({ path: path.join(EVIDENCE, "15-auto-cancelled-by-opt-out.png") });
      ok("unchecking Ask cancels an in-flight automatic download, never activates, and disables auto UI", "installed=false active=eng+chi_sim temp=[] auto tick disabled");
    } finally {
      await closePage(context);
      await closeHarness(harness);
    }
  }

  // ---------------------------------------------------------------------------
  // 9. Simplified Chinese copy is wired through the same Toast contract.
  // ---------------------------------------------------------------------------
  {
    const { harness } = await startScenario("zh-copy");
    const { context, page } = await newPage();
    try {
      await gotoHarness(page, harness, "japanese_paragraph.png", { lang: "zh" });
      const offer = await waitToast(page);
      const text = await offer.textContent();
      assert.match(text, /自动判断，仅供参考/);
      assert.match(text, /下载并启用/);
      assert.match(text, /暂不/);
      assert.match(text, /不再询问日语/);
      await page.screenshot({ path: path.join(EVIDENCE, "16-zh-copy-toast.png") });
      ok("Simplified Chinese Toast copy includes guess disclaimer, OCR activation statement, and all three actions", "自动判断，仅供参考 · 下载并启用 · 暂不 · 不再询问日语");
    } finally {
      await closePage(context);
      await closeHarness(harness);
    }
  }

  ok("all language-offer browser checks passed", `${passed} checks`);
} catch (error) {
  console.error("LANGUAGE-OFFER E2E FAILURE:", error?.stack || error);
  for (const context of contexts) {
    for (const page of context.pages()) {
      try {
        await page.screenshot({ path: path.join(EVIDENCE, "failure.png") });
      } catch {}
    }
  }
  process.exitCode = 1;
} finally {
  summary.passedChecks = passed;
  summary.completed = process.exitCode !== 1;
  summary.observations.harnesses = harnesses.size;
  writeFileSync(path.join(RESULTS, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  for (const context of [...contexts]) await context.close().catch(() => {});
  for (const harness of [...harnesses]) await harness.close().catch(() => {});
  await browser.close().catch(() => {});
}
