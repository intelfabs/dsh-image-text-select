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
  for (let attempt = 0; attempt < 10 && !registered; attempt += 1) {
    const separator = url.includes("?") ? "&" : "?";
    const candidate = attempt === 0 ? url : `${url}${separator}harnessLoadAttempt=${attempt}`;
    await target.goto(candidate, { waitUntil: "load" }).catch(() => {});
    // Retry a partial load too: a reset React/ReactDOM script leaves the
    // registration marker present but makes openManagement() unusable.
    registered = await target.evaluate(() =>
      Boolean(window.__itsRegistration && window.React && window.ReactDOM && window.__harness),
    ).catch(() => false);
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
const activationCheckbox = () => page.locator('[data-its-activate-after-download="true"]');
async function hostStatus() {
  const response = await fetch(`${harness.origin}/_dsh-image-text-select/languages/status`, { cache: "no-store" });
  assert.equal(response.status, 200);
  return response.json();
}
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
  assert.equal(await activationCheckbox().count(), 1);
  assert.equal(await activationCheckbox().isChecked(), true, "fresh installation defaults automatic activation ON");
  assert.equal(await page.getByLabel("Activate language packs after download.").count(), 1);

  const initial = await page.evaluate(() => {
    const sidebar = document.getElementById("sidebar");
    return {
      sidebarButtons: [...sidebar.querySelectorAll("button")].map((button) => button.getAttribute("aria-label") || button.textContent.trim()),
      viewerButtons: [...document.querySelectorAll("[data-document-zoom-frame] button")].map((button) => button.getAttribute("aria-label") || button.textContent.trim()),
      managementInSidebar: sidebar.querySelectorAll("[data-dsh-its-language-manager]").length,
      managementInChat: document.querySelectorAll("#chat [data-dsh-its-language-manager]").length,
      rowStates: Object.fromEntries(["eng", "chi_sim", "deu", "jpn"].map((code) => [code, document.querySelector(`[data-language-code="${code}"]`)?.dataset.languageState])),
      activeLanguages: Object.fromEntries(["eng", "chi_sim", "deu"].map((code) => [code, document.querySelector(`[data-active-language="${code}"] input`)?.checked ?? null])),
      activateAfterDownload: document.querySelector('[data-its-activate-after-download="true"]')?.checked,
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
  assert.deepEqual(initial.activeLanguages, { eng: true, chi_sim: true, deu: null });
  assert.equal(initial.activateAfterDownload, true);
  assert.match(initial.text, /English/);
  assert.match(initial.text, /Chinese \(Simplified\)/);
  assert.match(initial.text, /German/);
  assert.match(initial.text, /Japanese/);
  assert.match(initial.text, /Tesseract 4\.0\.0_best_int/);
  assert.match(initial.text, /MIT/);
  assert.match(initial.text, /Activate language packs after download\./);
  assert.match(initial.text, /Newly downloaded languages are added to the active OCR languages automatically\./);
  assert.equal(await page.locator('[data-language-code="deu"] [role="progressbar"]').count(), 0);
  await page.screenshot({ path: path.join(EVIDENCE, "01-management-outside-stock-viewer.png") });
  ok("language manager is a plugin settings section outside the untouched stock viewer", "3 stock controls; activation checkbox default checked; deu/jpn not installed; 0 upstream requests");

  // Preference save failure is reported in the management UI without changing host state.
  const preferencesRoute = "**/_dsh-image-text-select/languages/preferences";
  await page.route(preferencesRoute, async (route) => {
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "STORAGE_ERROR", message: "The language pack settings could not be saved." } }),
    });
  });
  await activationCheckbox().click();
  await page.waitForFunction(() => {
    const manager = document.querySelector("[data-dsh-its-language-manager]");
    return Boolean(manager?.querySelector('[role="alert"]')?.textContent?.includes("could not be saved on this computer"));
  }, null, { timeout: 5000 });
  assert.equal(await activationCheckbox().isChecked(), true, "failed save keeps the last host value checked");
  let hostAfterFailure = await hostStatus();
  assert.equal(hostAfterFailure.activateAfterDownload, true);
  await page.screenshot({ path: path.join(EVIDENCE, "02-preference-save-failure.png") });
  await page.unroute(preferencesRoute);
  ok("automatic activation checkbox reports preference-save failures normally");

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
  assert.deepEqual((await hostStatus()).active, ["eng", "chi_sim"]);
  await page.screenshot({ path: path.join(EVIDENCE, "03-download-failure-retry.png") });
  ok("failed HTTPS download is reported in settings with Retry and leaves no install or activation");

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
  await page.screenshot({ path: path.join(EVIDENCE, "04-download-progress.png") });
  await page.locator(rowSelector("deu")).getByRole("button", { name: "Cancel" }).click();
  await rowState("deu", "not-installed");
  assert.equal(await page.locator(rowSelector("deu")).getByRole("button", { name: "Download" }).count(), 1);
  assert.deepEqual(await (await import("node:fs/promises")).readdir(path.join(HOST_CACHE, "tmp")), []);
  assert.equal(existsSync(path.join(HOST_CACHE, "packs", "deu", DEU_SHA)), false);
  info = await upstreamInfo();
  assert.equal(info.upstreamRequests, 2);
  assert.deepEqual((await hostStatus()).active, ["eng", "chi_sim"]);
  ok("retry shows determinate progress and Cancel aborts/cleans a partial download without activation", `progress=${progressInfo.now}%`);

  // 3. Checksum failure over a completed transfer, then successful retry.
  await setMode("corrupt");
  await page.locator(rowSelector("deu")).getByRole("button", { name: "Download" }).click();
  await rowState("deu", "error", 20_000);
  const checksumText = await page.locator(rowSelector("deu")).textContent();
  assert.match(checksumText, /failed SHA-256 verification/);
  assert.equal(existsSync(path.join(HOST_CACHE, "packs", "deu", DEU_SHA)), false);
  assert.deepEqual((await hostStatus()).active, ["eng", "chi_sim"]);
  await setMode("normal");
  const beforeAutoActivation = await diagnostics();
  await page.locator(rowSelector("deu")).getByRole("button", { name: "Retry" }).click();
  await page.waitForFunction(() => {
    const row = document.querySelector('[data-language-code="deu"]');
    const progress = row?.querySelector('[role="progressbar"]');
    return row?.dataset.languageState === "downloading" && Number(progress?.getAttribute("aria-valuenow")) > 0;
  }, null, { timeout: 10_000 });
  await page.screenshot({ path: path.join(EVIDENCE, "05-successful-download-in-progress.png") });
  await rowState("deu", "installed", 30_000);
  assert.equal(await page.locator(rowSelector("deu")).getByRole("button", { name: "Remove" }).count(), 1);
  await waitLanguageReady("eng+chi_sim+deu", beforeAutoActivation.languageChanges + 1);
  const autoActivatedCache = await waitCacheLanguages("eng+chi_sim+deu");
  const afterAutoActivation = await diagnostics();
  assert.deepEqual(afterAutoActivation.activeLanguages, ["eng", "chi_sim", "deu"]);
  assert.ok(
    afterAutoActivation.recognitionsStarted > beforeAutoActivation.recognitionsStarted,
    "visible displayed image was rerun with the automatically activated language set",
  );
  assert.equal(afterAutoActivation.controllersCreated, beforeAutoActivation.controllersCreated, "existing controller handles the language transition");
  assert.notEqual(autoActivatedCache.key, defaultCache.key);
  assert.notEqual(autoActivatedCache.fingerprint, defaultCache.fingerprint);
  assert.match(
    autoActivatedCache.fingerprint,
    /^eng@4\.0\.0_best_int#[0-9a-f]{64}\+chi_sim@4\.0\.0_best_int#[0-9a-f]{64}\+deu@4\.0\.0_best_int#306c4280/,
  );
  assert.equal(await page.locator('[data-active-language="deu"] input[type="checkbox"]').isChecked(), true, "German active checkbox becomes checked automatically");
  assert.match(await page.locator(rowSelector("deu")).textContent(), /Installed[\s\S]*Active|Active[\s\S]*Installed/);
  info = await upstreamInfo();
  assert.equal(info.upstreamRequests, 4);
  const cachedModelFile = path.join(HOST_CACHE, "packs", "deu", DEU_SHA, "deu.traineddata.gz");
  assert.ok(existsSync(cachedModelFile));
  const modelBytes = readFileSync(cachedModelFile);
  assert.equal(modelBytes.length, DEU_BYTES);
  assert.equal(createHash("sha256").update(modelBytes).digest("hex"), DEU_SHA);
  const installedState = JSON.parse(readFileSync(path.join(HOST_CACHE, "state.json"), "utf8"));
  assert.equal(installedState.installed.deu.sha256, DEU_SHA);
  assert.equal(installedState.activateAfterDownload, true);
  assert.deepEqual(installedState.active, ["eng", "chi_sim", "deu"], "verified download commits installation and activation together");
  assert.deepEqual(await (await import("node:fs/promises")).readdir(path.join(HOST_CACHE, "tmp")), []);
  const modelRoute = await fetch(`${harness.origin}/_dsh-image-text-select/language-models/deu.traineddata.gz`);
  assert.equal(modelRoute.status, 200);
  assert.equal((await modelRoute.arrayBuffer()).byteLength, DEU_BYTES);
  assert.equal((await fetch(`${harness.origin}/_dsh-image-text-select/language-models/%2e%2e/deu.traineddata.gz`)).status, 404);
  await page.screenshot({ path: path.join(EVIDENCE, "06-german-installed-and-auto-active.png") });
  ok("checksum failure is retryable; verified Retry atomically installs and automatically activates German with rerun OCR", `${DEU_BYTES} bytes sha256=${DEU_SHA.slice(0, 12)}…`);

  // 4. Disabling automatic activation persists and changes only future completions.
  await activationCheckbox().click();
  await page.waitForFunction(() => {
    const checkbox = document.querySelector('[data-its-activate-after-download="true"]');
    return checkbox && !checkbox.checked && !checkbox.disabled;
  }, null, { timeout: 5000 });
  let optOutStatus = await hostStatus();
  assert.equal(optOutStatus.activateAfterDownload, false);
  assert.deepEqual(optOutStatus.active, ["eng", "chi_sim", "deu"], "unchecking does not deactivate already active German");
  assert.equal(await page.locator('[data-active-language="deu"] input[type="checkbox"]').isChecked(), true);
  let persistedOptOut = JSON.parse(readFileSync(path.join(HOST_CACHE, "state.json"), "utf8"));
  assert.equal(persistedOptOut.activateAfterDownload, false);
  assert.deepEqual(persistedOptOut.active, ["eng", "chi_sim", "deu"]);
  await page.screenshot({ path: path.join(EVIDENCE, "07-auto-activation-unchecked-persisted.png") });
  ok("unchecking automatic activation persists without changing already active languages");

  // Renderer reload sees the persisted opt-out and keeps the installed German active.
  await gotoHarness(page, `${baseUrl}?fixture=german_paragraph.png&plugin=1&reloaded=1`);
  await enableAndOpenManagement(page);
  await page.waitForFunction(() => {
    const viewer = window.__harness.current();
    const diagnostic = window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__;
    return Boolean(
      viewer &&
      diagnostic &&
      diagnostic.activeLanguages.join("+") === "eng+chi_sim+deu" &&
      ["ready", "empty"].includes(viewer.surface.dataset.dshItsOcrStatus),
    );
  }, null, { timeout: 90_000 });
  assert.equal(await activationCheckbox().isChecked(), false, "unchecked preference restored after renderer reload");
  assert.equal(await page.locator('[data-active-language="deu"] input[type="checkbox"]').isChecked(), true);
  optOutStatus = await hostStatus();
  assert.equal(optOutStatus.activateAfterDownload, false);
  assert.deepEqual(optOutStatus.active, ["eng", "chi_sim", "deu"]);
  await page.screenshot({ path: path.join(EVIDENCE, "08-opt-out-persisted-after-reload.png") });
  ok("renderer reload restores the persisted opt-out and installed German remains active");

  // Remove the already-active German, then download it again while opted out.
  const beforeOptOutRemove = await diagnostics();
  await page.locator(rowSelector("deu")).getByRole("button", { name: "Remove" }).click();
  await rowState("deu", "not-installed");
  await waitLanguageReady("eng+chi_sim", beforeOptOutRemove.languageChanges + 1);
  const beforeOptOutDownload = await diagnostics();
  await page.locator(rowSelector("deu")).getByRole("button", { name: "Download" }).click();
  await page.waitForFunction(() => document.querySelector('[data-language-code="deu"]')?.dataset.languageState === "downloading", null, { timeout: 10_000 });
  await rowState("deu", "installed", 30_000);
  await delay(300);
  const afterOptOutDownload = await diagnostics();
  assert.deepEqual(afterOptOutDownload.activeLanguages, ["eng", "chi_sim"], "disabled download never changes the OCR language set");
  assert.equal(afterOptOutDownload.languageChanges, beforeOptOutDownload.languageChanges);
  const installedInactiveState = JSON.parse(readFileSync(path.join(HOST_CACHE, "state.json"), "utf8"));
  assert.equal(installedInactiveState.activateAfterDownload, false);
  assert.deepEqual(installedInactiveState.active, ["eng", "chi_sim"]);
  assert.equal(installedInactiveState.installed.deu.sha256, DEU_SHA);
  const inactiveStatus = await hostStatus();
  assert.equal(inactiveStatus.catalog.find((entry) => entry.code === "deu").installed, true);
  assert.deepEqual(inactiveStatus.active, ["eng", "chi_sim"]);
  assert.equal(await page.locator('[data-active-language="deu"] input[type="checkbox"]').isChecked(), false, "German is installed but not active");
  assert.equal(await page.locator('[data-active-language="eng"] input[type="checkbox"]').isChecked(), true);
  assert.equal(await page.locator('[data-active-language="chi_sim"] input[type="checkbox"]').isChecked(), true);
  info = await upstreamInfo();
  assert.equal(info.upstreamRequests, 5);
  await page.screenshot({ path: path.join(EVIDENCE, "09-opt-out-german-installed-inactive.png") });
  ok("with the option unchecked, a successful download installs German but leaves it inactive");

  // Re-enabling the option must not retroactively activate the installed-inactive pack.
  await activationCheckbox().click();
  await page.waitForFunction(() => {
    const checkbox = document.querySelector('[data-its-activate-after-download="true"]');
    return checkbox && checkbox.checked && !checkbox.disabled;
  }, null, { timeout: 5000 });
  const reenabledStatus = await hostStatus();
  assert.equal(reenabledStatus.activateAfterDownload, true);
  assert.deepEqual(reenabledStatus.active, ["eng", "chi_sim"], "enabling after install does not retroactively activate German");
  assert.equal(await page.locator('[data-active-language="deu"] input[type="checkbox"]').isChecked(), false);
  await page.screenshot({ path: path.join(EVIDENCE, "10-enable-does-not-retroactively-activate.png") });
  ok("re-enabling automatic activation does not retroactively activate installed German");

  // 5. Offline manual activation and language-set transitions. Network is offline before any toggling.
  await setMode("offline");
  info = await upstreamInfo();
  const offlineRequestBaseline = info.upstreamRequests;
  let lifecycleFloor = (await diagnostics()).languageChanges;

  // English only first (to produce a distinct eng result for the same image).
  await setActiveCheckbox("chi_sim", false);
  lifecycleFloor += 1;
  await waitLanguageReady("eng", lifecycleFloor);
  await waitCacheLanguages("eng");
  // English + German combined.
  await setActiveCheckbox("deu", true);
  lifecycleFloor += 1;
  await waitLanguageReady("eng+deu", lifecycleFloor);
  const combinedCache = await waitCacheLanguages("eng+deu");
  const combinedOverlay = await page.evaluate(() => document.querySelector("[data-its-overlay]")?.textContent || "");
  assert.match(combinedOverlay, /Deutsch/);
  assert.match(combinedOverlay, /Sprachpakete/);
  assert.match(combinedOverlay, /English text still works together with German/);
  assert.match(combinedOverlay, /Gerät/);
  await page.screenshot({ path: path.join(EVIDENCE, "11-german-plus-english-active-offline.png") });
  // German only.
  await setActiveCheckbox("eng", false);
  lifecycleFloor += 1;
  await waitLanguageReady("deu", lifecycleFloor);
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
  await page.screenshot({ path: path.join(EVIDENCE, "12-german-only-offline-ready.png") });
  ok("offline manual activation supports English+German and German-only with distinct cached results", `combined key ≠ deu key; upstream stayed ${offlineRequestBaseline}`);

  // 6. Native selection/copy from the newly installed language overlay.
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

  // 7. Returning to previously used language sets hits their own cache entries; no duplicate recognition.
  const beforeRevisit = await diagnostics();
  await setActiveCheckbox("eng", true); // deu+eng -> canonical eng+deu
  lifecycleFloor += 1;
  await waitLanguageReady("eng+deu", lifecycleFloor);
  await page.waitForFunction((minimum) => (window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__?.cacheHits ?? 0) >= minimum, beforeRevisit.cacheHits + 1);
  const afterCombinedRevisit = await diagnostics();
  assert.equal(afterCombinedRevisit.recognitionsStarted, beforeRevisit.recognitionsStarted, "combined revisit was a cache hit");
  await setActiveCheckbox("eng", false); // back to deu-only
  lifecycleFloor += 1;
  await waitLanguageReady("deu", lifecycleFloor);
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

  // 8. Fresh browser context, external network offline, empty IndexedDB, persisted active deu.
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
    await offlinePage.screenshot({ path: path.join(EVIDENCE, "13-new-account-context-cold-offline-german.png") });
    ok("downloaded German works offline after reload in a fresh context with empty cache", JSON.stringify({ recognitionsStarted: 1, cacheHits: 0, upstream: info.upstreamRequests }));
  } finally {
    await offlineContext.close();
  }

  // 9. Remove: file/route gone, active set falls back safely, stock viewer stays untouched.
  const beforeFinalRemove = await diagnostics();
  await page.locator(rowSelector("deu")).getByRole("button", { name: "Remove" }).click();
  await rowState("deu", "not-installed");
  await waitLanguageReady("eng+chi_sim", beforeFinalRemove.languageChanges + 1);
  assert.equal(await page.locator(rowSelector("deu")).getByRole("button", { name: "Download" }).count(), 1);
  assert.equal(existsSync(path.join(HOST_CACHE, "packs", "deu", DEU_SHA)), false);
  const removedState = JSON.parse(readFileSync(path.join(HOST_CACHE, "state.json"), "utf8"));
  assert.equal(removedState.installed.deu, undefined);
  assert.deepEqual(removedState.active, ["eng", "chi_sim"]);
  assert.equal(removedState.activateAfterDownload, true);
  assert.equal((await fetch(`${harness.origin}/_dsh-image-text-select/language-models/deu.traineddata.gz`)).status, 404);
  assert.equal(await page.locator('[data-active-language="deu"]').count(), 0);
  assert.equal(await page.locator('[data-active-language="eng"] input').isChecked(), true);
  assert.equal(await page.locator('[data-active-language="chi_sim"] input').isChecked(), true);
  assert.equal(await activationCheckbox().isChecked(), true);
  const viewerAfterRemoval = await page.evaluate(() => ({
    viewerButtons: [...document.querySelectorAll("[data-document-zoom-frame] button")].map((button) => button.getAttribute("aria-label") || button.textContent.trim()),
    managementInSidebar: document.querySelectorAll("#sidebar [data-dsh-its-language-manager]").length,
  }));
  assert.deepEqual(viewerAfterRemoval.viewerButtons, ["Zoom out", "Choose zoom", "Zoom in"]);
  assert.equal(viewerAfterRemoval.managementInSidebar, 0);
  await page.screenshot({ path: path.join(EVIDENCE, "14-after-removal-fallback-english-chinese.png") });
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
