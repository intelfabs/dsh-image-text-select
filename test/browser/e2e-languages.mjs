#!/usr/bin/env node
/**
 * Browser E2E for opt-in OCR language packs.
 *
 * Uses real Edge, the real built client/host responders, the actual pinned
 * German Tesseract model bytes in test-only fixtures, a deterministic
 * CDN-emulating upstream transport, and a management surface rendered outside
 * the stock viewer from the plugin's captured settings.section registration.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { normalizeCopiedText } from "../../src/client/copy.js";
import { startHarnessServer } from "./harness-server.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const EVIDENCE = path.join(ROOT, "evidence", "browser-languages");
const RESULTS = path.join(ROOT, "test-results", "e2e-languages");
const HOST_CACHE = path.join(RESULTS, "host-cache");
const DEU_SHA = "306c4280d0cbed46fbff727486bd43b92730181bae80f56941a091f363bdf28b";
const DEU_BYTES = 1333102;
rmSync(EVIDENCE, { recursive: true, force: true });
rmSync(RESULTS, { recursive: true, force: true });
mkdirSync(EVIDENCE, { recursive: true });
mkdirSync(HOST_CACHE, { recursive: true });

const summary = { environment: "Edge headless + host responders + stock DOM replica", checks: [], observations: {} };
let passed = 0;
function ok(name, detail = "") {
  passed += 1;
  summary.checks.push({ name, detail });
  console.log(`PASS ${passed} ${name}${detail ? " — " + detail : ""}`);
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const harness = await startHarnessServer({
  languageCacheDir: HOST_CACHE,
  languageChunkDelayMs: 55,
  languageMode: "normal",
});
async function setMode(mode) {
  const response = await fetch(`${harness.origin}/__lang-mode?mode=${mode}`, { method: "POST" });
  assert.equal(response.status, 200);
}
async function upstreamInfo() {
  return (await fetch(`${harness.origin}/__lang-info`)).json();
}

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const context = await browser.newContext({ viewport: { width: 1480, height: 1040 }, deviceScaleFactor: 1 });
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: harness.origin });
const page = await context.newPage();
page.on("pageerror", (error) => console.log("PAGEERROR", String(error)));
page.on("console", (message) => {
  if (message.type() === "error" && !/Parameter not found/.test(message.text())) {
    console.log("CONSOLE ERROR", message.text());
  }
});

const baseUrl = `${harness.origin}/harness.html`;
async function gotoHarness(target, url) {
  let registered = false;
  for (let attempt = 0; attempt < 6 && !registered; attempt += 1) {
    const separator = url.includes("?") ? "&" : "?";
    const candidate = attempt === 0 ? url : `${url}${separator}harnessLoadAttempt=${attempt}`;
    await target.goto(candidate, { waitUntil: "load" }).catch(() => {});
    registered = await target.evaluate(() => Boolean(window.__itsRegistration)).catch(() => false);
    if (!registered) await target.waitForTimeout(150);
  }
  assert.equal(registered, true, "plugin bundle loaded in harness");
}

async function enableAndOpenManagement(target) {
  await target.waitForFunction(() => Boolean(window.__harness?.initialReady));
  await target.evaluate(() => window.__harness.initialReady);
  await target.waitForFunction(() => Boolean(window.__harness.enhancer), null, { timeout: 15_000 });
  await target.evaluate(() => window.__harness.openManagement());
  await target.waitForSelector('[data-dsh-its-language-manager="true"][data-language-loaded="true"]', { timeout: 15_000 });
}

const diagnostics = (target = page) => target.evaluate(() => ({ ...window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__ }));
const rowSelector = (code) => `[data-language-code="${code}"]`;
async function rowState(code, state, timeout = 15_000) {
  await page.waitForFunction(({ code, state }) => {
    return document.querySelector(`[data-language-code="${code}"]`)?.dataset.languageState === state;
  }, { code, state }, { timeout });
}
async function waitLanguageReady(expected, minimumChanges, timeout = 120_000) {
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
async function setActiveCheckbox(code, checked) {
  const locator = page.locator(`[data-active-language="${code}"] input[type="checkbox"]`);
  if ((await locator.isChecked()) !== checked) await locator.click();
}
async function cacheRecords(target = page) {
  return target.evaluate(async () => {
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
async function waitCacheLanguages(expected, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const records = await cacheRecords();
    const match = records.find((record) => record.languages.join("+") === expected);
    if (match) return match;
    if (Date.now() > deadline) throw new Error(`No cache record for languages ${expected}`);
    await delay(50);
  }
}

try {
  await gotoHarness(page, `${baseUrl}?fixture=german_paragraph.png&plugin=1`);
  await enableAndOpenManagement(page);
  await page.waitForFunction(() => {
    const viewer = window.__harness.current();
    return Boolean(viewer && ["ready", "empty"].includes(viewer.surface.dataset.dshItsOcrStatus));
  }, null, { timeout: 90_000 });
  const defaultCache = await waitCacheLanguages("eng+chi_sim");
  assert.match(defaultCache.fingerprint, /^eng@4\.0\.0_best_int#[0-9a-f]{64}\+chi_sim@4\.0\.0_best_int#[0-9a-f]{64}$/);
  assert.ok(existsSync(path.join(ROOT, "test", "fixtures", "models", "deu.traineddata.gz")));
  let info = await upstreamInfo();
  assert.equal(info.upstreamRequests, 0, "opening settings/status must not start an upstream download");

  const initial = await page.evaluate(() => {
    const sidebar = document.getElementById("sidebar");
    return {
      sidebarButtons: [...sidebar.querySelectorAll("button")].map((button) => button.getAttribute("aria-label") || button.textContent.trim()),
      viewerButtons: [...document.querySelectorAll("[data-document-zoom-frame] button")].map((button) => button.getAttribute("aria-label") || button.textContent.trim()),
      managementInSidebar: sidebar.querySelectorAll("[data-dsh-its-language-manager]").length,
      managementInChat: document.querySelectorAll("#chat [data-dsh-its-language-manager]").length,
      rowStates: Object.fromEntries(["eng", "chi_sim", "deu", "jpn"].map((code) => [code, document.querySelector(`[data-language-code="${code}"]`)?.dataset.languageState])),
      text: document.querySelector("[data-dsh-its-language-manager]")?.textContent || "",
    };
  });
  assert.deepEqual(initial.viewerButtons, ["Zoom out", "Choose zoom", "Zoom in"]);
  assert.equal(initial.managementInSidebar, 0);
  assert.equal(initial.managementInChat, 1);
  assert.equal(initial.rowStates.eng, "bundled");
  assert.equal(initial.rowStates.chi_sim, "bundled");
  assert.equal(initial.rowStates.deu, "not-installed");
  assert.equal(initial.rowStates.jpn, "not-installed");
  assert.match(initial.text, /English/);
  assert.match(initial.text, /Chinese \(Simplified\)/);
  assert.match(initial.text, /German/);
  assert.match(initial.text, /Japanese/);
  assert.match(initial.text, /Tesseract 4\.0\.0_best_int/);
  assert.match(initial.text, /MIT/);
  assert.equal(await page.locator('[data-language-code="deu"] [role="progressbar"]').count(), 0);
  await page.screenshot({ path: path.join(EVIDENCE, "01-management-outside-stock-viewer.png") });
  ok("language manager is a plugin settings section outside the untouched stock viewer", "3 stock controls; deu/jpn not installed; 0 upstream requests");

  // 1. Failed network download + Retry.
  await setMode("fail");
  await page.locator(rowSelector("deu")).getByRole("button", { name: "Download" }).click();
  await rowState("deu", "error");
  const failureText = await page.locator(rowSelector("deu")).textContent();
  assert.match(failureText, /Download failed/);
  assert.match(failureText, /server returned an error/);
  assert.equal(await page.locator(rowSelector("deu")).getByRole("button", { name: "Retry" }).count(), 1);
  info = await upstreamInfo();
  assert.equal(info.upstreamRequests, 1);
  assert.equal(JSON.parse(readFileSync(path.join(HOST_CACHE, "state.json"), "utf8")).installed.deu, undefined);
  await page.screenshot({ path: path.join(EVIDENCE, "02-download-failure-retry.png") });
  ok("failed HTTPS download is reported in settings with Retry and leaves no install");

  // 2. Retry with progress, then Cancel.
  await setMode("slow");
  await page.locator(rowSelector("deu")).getByRole("button", { name: "Retry" }).click();
  await page.waitForFunction(() => {
    const row = document.querySelector('[data-language-code="deu"]');
    if (row?.dataset.languageState !== "downloading") return false;
    const progress = row.querySelector('[role="progressbar"]');
    const value = Number(progress?.getAttribute("aria-valuenow"));
    return value > 0 && value < 100;
  }, null, { timeout: 10_000 });
  const progressInfo = await page.evaluate(() => {
    const row = document.querySelector('[data-language-code="deu"]');
    const progress = row.querySelector('[role="progressbar"]');
    return {
      state: row.dataset.languageState,
      text: row.textContent,
      now: progress.getAttribute("aria-valuenow"),
      max: progress.getAttribute("aria-valuemax"),
      width: row.querySelector(".dsh-its-lang-progress-fill")?.style.width,
    };
  });
  assert.equal(progressInfo.max, "100");
  assert.ok(Number(progressInfo.now) > 0);
  assert.match(progressInfo.text, /Downloading \d+%|Verifying download/);
  await page.screenshot({ path: path.join(EVIDENCE, "03-download-progress.png") });
  await page.locator(rowSelector("deu")).getByRole("button", { name: "Cancel" }).click();
  await rowState("deu", "not-installed");
  assert.equal(await page.locator(rowSelector("deu")).getByRole("button", { name: "Download" }).count(), 1);
  assert.deepEqual(await (await import("node:fs/promises")).readdir(path.join(HOST_CACHE, "tmp")), []);
  assert.equal(existsSync(path.join(HOST_CACHE, "packs", "deu", DEU_SHA)), false);
  info = await upstreamInfo();
  assert.equal(info.upstreamRequests, 2);
  ok("retry shows determinate progress and Cancel aborts/cleans a partial download", `progress=${progressInfo.now}%`);

  // 3. Checksum failure over a completed transfer, then successful retry.
  await setMode("corrupt");
  await page.locator(rowSelector("deu")).getByRole("button", { name: "Download" }).click();
  await rowState("deu", "error", 20_000);
  const checksumText = await page.locator(rowSelector("deu")).textContent();
  assert.match(checksumText, /failed SHA-256 verification/);
  assert.equal(existsSync(path.join(HOST_CACHE, "packs", "deu", DEU_SHA)), false);
  await setMode("normal");
  await page.locator(rowSelector("deu")).getByRole("button", { name: "Retry" }).click();
  await page.waitForFunction(() => {
    const row = document.querySelector('[data-language-code="deu"]');
    const progress = row?.querySelector('[role="progressbar"]');
    return row?.dataset.languageState === "downloading" && Number(progress?.getAttribute("aria-valuenow")) > 0;
  }, null, { timeout: 10_000 });
  await page.screenshot({ path: path.join(EVIDENCE, "04-successful-download-in-progress.png") });
  await rowState("deu", "installed", 30_000);
  assert.equal(await page.locator(rowSelector("deu")).getByRole("button", { name: "Remove" }).count(), 1);
  info = await upstreamInfo();
  assert.equal(info.upstreamRequests, 4);
  const cachedModelFile = path.join(HOST_CACHE, "packs", "deu", DEU_SHA, "deu.traineddata.gz");
  assert.ok(existsSync(cachedModelFile));
  const modelBytes = readFileSync(cachedModelFile);
  assert.equal(modelBytes.length, DEU_BYTES);
  assert.equal(createHash("sha256").update(modelBytes).digest("hex"), DEU_SHA);
  const installedState = JSON.parse(readFileSync(path.join(HOST_CACHE, "state.json"), "utf8"));
  assert.equal(installedState.installed.deu.sha256, DEU_SHA);
  assert.deepEqual(installedState.active, ["eng", "chi_sim"], "download does not silently activate the new model");
  assert.deepEqual(await (await import("node:fs/promises")).readdir(path.join(HOST_CACHE, "tmp")), []);
  const modelRoute = await fetch(`${harness.origin}/_dsh-image-text-select/language-models/deu.traineddata.gz`);
  assert.equal(modelRoute.status, 200);
  assert.equal((await modelRoute.arrayBuffer()).byteLength, DEU_BYTES);
  assert.equal((await fetch(`${harness.origin}/_dsh-image-text-select/language-models/%2e%2e/deu.traineddata.gz`)).status, 404);
  await page.screenshot({ path: path.join(EVIDENCE, "05-german-installed-not-yet-active.png") });
  ok("checksum failure is retryable; verified download is atomically cached and served by catalog route", `${DEU_BYTES} bytes sha256=${DEU_SHA.slice(0, 12)}…`);

  // 4. Offline activation and language-set transitions. Network is offline before any toggling.
  await setMode("offline");
  info = await upstreamInfo();
  const offlineRequestBaseline = info.upstreamRequests;

  // English only first (to produce a distinct eng result for the same image).
  await setActiveCheckbox("chi_sim", false);
  await waitLanguageReady("eng", 1);
  await waitCacheLanguages("eng");
  // English + German combined.
  await setActiveCheckbox("deu", true);
  await waitLanguageReady("eng+deu", 2);
  const combinedCache = await waitCacheLanguages("eng+deu");
  const combinedOverlay = await page.evaluate(() => document.querySelector("[data-its-overlay]")?.textContent || "");
  assert.match(combinedOverlay, /Deutsch/);
  assert.match(combinedOverlay, /Sprachpakete/);
  assert.match(combinedOverlay, /English text still works together with German/);
  assert.match(combinedOverlay, /Gerät/);
  await page.screenshot({ path: path.join(EVIDENCE, "06-german-plus-english-active-offline.png") });
  // German only.
  await setActiveCheckbox("eng", false);
  await waitLanguageReady("deu", 3);
  const germanCache = await waitCacheLanguages("deu");
  const germanOverlay = await page.evaluate(() => document.querySelector("[data-its-overlay]")?.textContent || "");
  assert.match(germanOverlay, /Deutsch wird jetzt lokal erkannt/);
  assert.match(germanOverlay, /Sprachpakete werden nur bei Bedarf geladen/);
  assert.match(germanOverlay, /Bilder und Texte bleiben auf diesem Gerät/);
  info = await upstreamInfo();
  assert.equal(info.upstreamRequests, offlineRequestBaseline, "installed model recognition performs no upstream download");
  assert.notEqual(combinedCache.key, germanCache.key);
  assert.notEqual(combinedCache.fingerprint, germanCache.fingerprint);
  assert.deepEqual(combinedCache.languages, ["eng", "deu"]);
  assert.deepEqual(germanCache.languages, ["deu"]);
  assert.match(combinedCache.fingerprint, /^eng@4\.0\.0_best_int#[0-9a-f]{64}\+deu@4\.0\.0_best_int#306c4280/);
  assert.match(germanCache.fingerprint, /^deu@4\.0\.0_best_int#306c4280/);
  await page.screenshot({ path: path.join(EVIDENCE, "07-german-only-offline-ready.png") });
  ok("offline activation supports English+German and German-only with distinct cached results", `combined key ≠ deu key; upstream stayed ${offlineRequestBaseline}`);

  // 5. Native selection/copy from the newly installed language overlay.
  const germanTarget = await page.evaluate(() => {
    const token = [...document.querySelectorAll(".dsh-its-token")].find((node) => node.textContent.startsWith("Deutsch"));
    if (!token) return null;
    const rect = token.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, text: token.textContent };
  });
  assert.ok(germanTarget, "German token is selectable in the transparent overlay");
  const y = germanTarget.top + germanTarget.height / 2;
  await page.mouse.move(germanTarget.left + 1, y);
  await page.mouse.down();
  await page.mouse.move(germanTarget.left + germanTarget.width - 1, y, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  const selectedRaw = await page.evaluate(() => window.getSelection().toString());
  await page.keyboard.press("Control+c");
  await page.waitForTimeout(120);
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(clipboard, /Deutsch/);
  assert.equal(clipboard, normalizeCopiedText(selectedRaw));
  summary.observations.germanClipboard = clipboard;
  ok("native mouse selection + Ctrl+C copies recognized German text", JSON.stringify(clipboard));

  // 6. Returning to previously used language sets hits their own cache entries; no duplicate recognition.
  const beforeRevisit = await diagnostics();
  await setActiveCheckbox("eng", true); // deu+eng -> canonical eng+deu
  await waitLanguageReady("eng+deu", 4);
  await page.waitForFunction((minimum) => (window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__?.cacheHits ?? 0) >= minimum, beforeRevisit.cacheHits + 1);
  const afterCombinedRevisit = await diagnostics();
  assert.equal(afterCombinedRevisit.recognitionsStarted, beforeRevisit.recognitionsStarted, "combined revisit was a cache hit");
  await setActiveCheckbox("eng", false); // back to deu-only
  await waitLanguageReady("deu", 5);
  await page.waitForFunction((minimum) => (window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__?.cacheHits ?? 0) >= minimum, afterCombinedRevisit.cacheHits + 1);
  const afterGermanRevisit = await diagnostics();
  assert.equal(afterGermanRevisit.recognitionsStarted, beforeRevisit.recognitionsStarted, "German-only revisit was a cache hit");
  assert.equal(afterGermanRevisit.controllersCreated, 1, "language switches keep one controller lifetime");
  const allRecords = await cacheRecords();
  const sameImage = allRecords.filter((record) => record.sourceHash === defaultCache.sourceHash);
  const languageKeys = new Set(sameImage.filter((record) => ["eng+chi_sim", "eng", "eng+deu", "deu"].includes(record.languages.join("+"))).map((record) => record.key));
  assert.ok(languageKeys.size >= 4, `same image has isolated entries for all tested model sets: ${languageKeys.size}`);
  assert.ok(sameImage.every((record) => record.languages.join("+") === "eng+chi_sim" ? true : typeof record.fingerprint === "string"));
  summary.observations.cacheKeysByLanguage = sameImage.map((record) => ({ languages: record.languages, key: record.key }));
  ok("same image cache entries are isolated by language codes + pinned model fingerprints", `${languageKeys.size} distinct keys; revisits used cache`);

  // 7. Fresh browser context, external network offline, empty IndexedDB, persisted active deu.
  const offlineContext = await browser.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1 });
  const offlinePage = await offlineContext.newPage();
  try {
    await gotoHarness(offlinePage, `${baseUrl}?fixture=german_paragraph.png&plugin=1`);
    await offlinePage.evaluate(() => window.__harness.initialReady);
    await offlinePage.waitForFunction(() => {
      const diagnostic = window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__;
      const viewer = window.__harness.current();
      return Boolean(
        diagnostic &&
        diagnostic.activeLanguages.join("+") === "deu" &&
        diagnostic.recognitionsSucceeded >= 1 &&
        viewer?.surface.dataset.dshItsOcrStatus === "ready" &&
        viewer.surface.querySelector("[data-its-overlay]"),
      );
    }, null, { timeout: 90_000 });
    const offlineDiagnostics = await offlinePage.evaluate(() => ({ ...window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__ }));
    assert.equal(offlineDiagnostics.recognitionsStarted, 1);
    assert.equal(offlineDiagnostics.cacheHits, 0, "fresh browser context starts with empty IndexedDB");
    assert.equal(offlineDiagnostics.controllersCreated, 1);
    assert.equal(offlineDiagnostics.languageChanges, 0, "persisted deu loaded before automatic OCR started");
    const offlineText = await offlinePage.evaluate(() => document.querySelector("[data-its-overlay]")?.textContent || "");
    assert.match(offlineText, /Deutsch wird jetzt lokal erkannt/);
    assert.match(offlineText, /Sprachpakete/);
    info = await upstreamInfo();
    assert.equal(info.upstreamRequests, offlineRequestBaseline, "cold offline OCR fetched only the local authenticated model route");
    // waitCacheLanguages defaults to the main page; inspect the fresh page directly.
    let freshRecord = null;
    for (let attempt = 0; attempt < 200 && !freshRecord; attempt += 1) {
      freshRecord = (await cacheRecords(offlinePage)).find((record) => record.languages.join("+") === "deu");
      if (!freshRecord) await delay(50);
    }
    assert.ok(freshRecord, "cold offline deu result was cached in IndexedDB");
    assert.equal(freshRecord.fingerprint, germanCache.fingerprint);
    assert.equal(freshRecord.key, germanCache.key, "cold offline run used the same language/model cache identity");
    summary.observations.offlineColdDiagnostics = offlineDiagnostics;
    await offlinePage.screenshot({ path: path.join(EVIDENCE, "08-new-account-context-cold-offline-german.png") });
    ok("downloaded German works offline after reload in a fresh context with empty cache", JSON.stringify({ recognitionsStarted: 1, cacheHits: 0, upstream: info.upstreamRequests }));
  } finally {
    await offlineContext.close();
  }

  // 8. Remove: file/route gone, active set falls back safely, stock viewer stays untouched.
  await page.locator(rowSelector("deu")).getByRole("button", { name: "Remove" }).click();
  await rowState("deu", "not-installed");
  await waitLanguageReady("eng+chi_sim", 6);
  assert.equal(await page.locator(rowSelector("deu")).getByRole("button", { name: "Download" }).count(), 1);
  assert.equal(existsSync(path.join(HOST_CACHE, "packs", "deu", DEU_SHA)), false);
  const removedState = JSON.parse(readFileSync(path.join(HOST_CACHE, "state.json"), "utf8"));
  assert.equal(removedState.installed.deu, undefined);
  assert.deepEqual(removedState.active, ["eng", "chi_sim"]);
  assert.equal((await fetch(`${harness.origin}/_dsh-image-text-select/language-models/deu.traineddata.gz`)).status, 404);
  assert.equal(await page.locator('[data-active-language="deu"]').count(), 0);
  assert.equal(await page.locator('[data-active-language="eng"] input').isChecked(), true);
  assert.equal(await page.locator('[data-active-language="chi_sim"] input').isChecked(), true);
  const viewerAfterRemoval = await page.evaluate(() => ({
    viewerButtons: [...document.querySelectorAll("[data-document-zoom-frame] button")].map((button) => button.getAttribute("aria-label") || button.textContent.trim()),
    managementInSidebar: document.querySelectorAll("#sidebar [data-dsh-its-language-manager]").length,
  }));
  assert.deepEqual(viewerAfterRemoval.viewerButtons, ["Zoom out", "Choose zoom", "Zoom in"]);
  assert.equal(viewerAfterRemoval.managementInSidebar, 0);
  await page.screenshot({ path: path.join(EVIDENCE, "09-after-removal-fallback-english-chinese.png") });
  ok("Remove deletes the pack, invalidates its model route, and falls back to bundled active languages", "active=[eng,chi_sim]; viewer controls unchanged");

  ok("all language-pack browser checks passed", `${passed} checks`);
} catch (error) {
  console.error("LANGUAGE E2E FAILURE:", error?.stack || error);
  try {
    await page.screenshot({ path: path.join(EVIDENCE, "failure.png") });
  } catch {}
  process.exitCode = 1;
} finally {
  summary.passedChecks = passed;
  summary.completed = process.exitCode !== 1;
  writeFileSync(path.join(RESULTS, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  await browser.close().catch(() => {});
  await harness.close().catch(() => {});
}
