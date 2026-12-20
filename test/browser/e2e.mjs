#!/usr/bin/env node
/**
 * Browser E2E for the stock-viewer enhancer.
 *
 * Runs the built plugin bundle against a faithful replica of DSH's stock
 * ImageBody/zoom DOM (including stock menu gestures and original-byte copy /
 * download behavior), with real Chromium, the real bundled Tesseract worker,
 * real Chinese/English models, native selection, and real image clipboard.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { normalizeCopiedText } from "../../src/client/copy.js";
import { startHarnessServer } from "./harness-server.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const EVIDENCE = path.join(ROOT, "evidence", "browser-stock");
const RESULTS = path.join(ROOT, "test-results", "e2e");
const FIXTURES = path.join(ROOT, "test", "fixtures");
rmSync(EVIDENCE, { recursive: true, force: true });
rmSync(RESULTS, { recursive: true, force: true });
mkdirSync(EVIDENCE, { recursive: true });
mkdirSync(RESULTS, { recursive: true });

const summary = { environment: "Edge headless + stock ImageBody DOM replica", checks: [], observations: {} };
let passed = 0;
function ok(name, detail = "") {
  passed += 1;
  summary.checks.push({ name, detail });
  console.log(`PASS ${passed} ${name}${detail ? " — " + detail : ""}`);
}
function approx(actual, expected, tolerance, message) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: actual=${actual} expected=${expected} tolerance=${tolerance}`);
}
function rectsClose(a, b, tolerance = 0.08) {
  for (let i = 0; i < 4; i += 1) approx(a[i], b[i], tolerance, "rect[" + i + "]");
}
function runPython(code, args = []) {
  const result = spawnSync("python", ["-c", code, ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`python failed: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}
function screenshotDiff(first, second) {
  const code = [
    "from PIL import Image, ImageChops, ImageStat",
    "import json, sys",
    "a=Image.open(sys.argv[1]).convert('RGB'); b=Image.open(sys.argv[2]).convert('RGB')",
    "d=ImageChops.difference(a,b); s=ImageStat.Stat(d)",
    "print(json.dumps({'mean': sum(s.mean)/3, 'max': max(v[1] for v in s.extrema), 'bbox': d.getbbox()}))",
  ].join("\n");
  return JSON.parse(runPython(code, [first, second]));
}

const harness = await startHarnessServer();
const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const context = await browser.newContext({
  viewport: { width: 1200, height: 900 },
  deviceScaleFactor: 1,
  acceptDownloads: true,
});
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: harness.origin });
const page = await context.newPage();
page.on("pageerror", (error) => console.log("PAGEERROR", String(error)));
page.on("console", (message) => {
  if (message.type() === "error") console.log("CONSOLE ERROR", message.text());
});

const baseUrl = `${harness.origin}/harness.html`;
async function gotoHarness(target, url) {
  let registered = false;
  for (let attempt = 0; attempt < 10 && !registered; attempt += 1) {
    // Edge's network service occasionally resets the very first local script
    // response after a cold launch; navigating again recovers the same URL.
    const separator = url.includes("?") ? "&" : "?";
    const candidate = attempt === 0 ? url : `${url}${separator}harnessLoadAttempt=${attempt}`;
    await target.goto(candidate, { waitUntil: "load" }).catch(() => {});
    registered = await target.evaluate(() =>
      Boolean(window.__itsRegistration && window.React && window.ReactDOM && window.__harness),
    ).catch(() => false);
    if (!registered) await target.waitForTimeout(150);
  }
  assert.equal(registered, true, "plugin bundle loaded in harness");
  assert.equal(await target.evaluate(() => window.__itsRegistration?.id), "dsh-image-text-select");
}
const readySelector = () =>
  page.waitForFunction(
    () => {
      const viewer = window.__harness.current();
      return Boolean(
        viewer &&
          viewer.surface.dataset.dshItsOcrStatus === "ready" &&
          viewer.surface.querySelector(":scope > [data-its-overlay]"),
      );
    },
    null,
    { timeout: 90_000 },
  );
const diagnostics = () => page.evaluate(() => ({ ...window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__ }));
const geometry = () =>
  page.evaluate(() => {
    const viewer = window.__harness.current();
    const img = viewer.img.getBoundingClientRect();
    const overlay = viewer.surface.querySelector(":scope > [data-its-overlay]")?.getBoundingClientRect();
    const surface = viewer.surface.getBoundingClientRect();
    const section = viewer.section.getBoundingClientRect();
    return {
      img: [img.x, img.y, img.width, img.height],
      overlay: overlay ? [overlay.x, overlay.y, overlay.width, overlay.height] : null,
      surface: [surface.x, surface.y, surface.width, surface.height],
      section: [section.x, section.y, section.width, section.height],
      mode: viewer.section.dataset.documentZoomMode,
      rotation: viewer.surface.dataset.dshItsRotation,
    };
  });
async function assertOverlayTracksImage(label, tolerance = 0.15) {
  const g = await geometry();
  assert.ok(g.overlay, `${label}: overlay exists`);
  rectsClose(g.overlay, g.img, tolerance);
  return g;
}

try {
  await gotoHarness(page, `${baseUrl}?fixture=demo_screenshot.png`);
  await page.evaluate(() => window.__harness.initialReady);
  await page.evaluate(() => {
    window.__pixelHash = async (blob) => {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", pixels));
      return { width: canvas.width, height: canvas.height, sha256: [...digest].map((b) => b.toString(16).padStart(2, "0")).join("") };
    };
  });
  const baseline = await page.evaluate(() => window.__harness.snapshot());
  const baselineButtons = await page.locator("#sidebar button").allTextContents();
  assert.equal(baseline.imgStillDirectChild, true);
  assert.equal(baseline.overlayCount, 0);
  assert.equal(baseline.controlCount, 3);
  assert.equal(baseline.topButtons, 0);
  const beforeShot = path.join(EVIDENCE, "01-stock-baseline-before-plugin.png");
  await page.screenshot({ path: beforeShot });
  ok("stock fixture baseline captured", "3 stock zoom buttons, no plugin nodes");

  await page.evaluate(() => window.__harness.enablePlugin());
  await page.waitForFunction(
    () => {
      const viewer = window.__harness.current();
      return Boolean(viewer && ["preparing", "recognizing", "ready"].includes(viewer.surface.dataset.dshItsOcrStatus));
    },
    null,
    { timeout: 15_000 },
  );
  const preparing = await page.evaluate(() => {
    const viewer = window.__harness.current();
    return { status: viewer.surface.dataset.dshItsOcrStatus, overlay: Boolean(viewer.surface.querySelector("[data-its-overlay]")) };
  });
  const duringShot = path.join(EVIDENCE, "02-silent-ocr-in-progress.png");
  await page.screenshot({ path: duringShot });
  const duringDiff = screenshotDiff(beforeShot, duringShot);
  assert.ok(duringDiff.max <= 1, `OCR in-progress must not alter pixels: ${JSON.stringify(duringDiff)}`);
  assert.equal(preparing.overlay, false);
  ok("automatic OCR is silent while preparing/recognizing", `status=${preparing.status}, screenshot max diff=${duringDiff.max}`);

  await readySelector();
  await page.waitForFunction(() => (window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__?.cacheWrites ?? 0) >= 1, null, { timeout: 15_000 });
  const after = await page.evaluate(() => window.__harness.snapshot());
  assert.equal(after.imgStillDirectChild, true);
  assert.equal(after.overlayCount, 1);
  assert.equal(after.surfaceDirectChildren, 2, "stock img + one transparent overlay");
  assert.equal(after.controlCount, 3);
  assert.equal(after.topButtons, 0);
  assert.deepEqual(await page.locator("#sidebar button").allTextContents(), baselineButtons);
  for (const key of ["frame", "img", "surface", "section", "controls"]) {
    rectsClose(after[key], baseline[key], 0.05);
  }
  for (const prop of ["background", "backgroundImage", "padding", "borderRadius", "display", "width", "height", "transform"]) {
    assert.equal(after.imgStyle[prop], baseline.imgStyle[prop], `stock img ${prop}`);
    assert.equal(after.surfaceStyle[prop], baseline.surfaceStyle[prop], `stock surface ${prop}`);
    assert.equal(after.frameStyle[prop], baseline.frameStyle[prop], `stock frame ${prop}`);
    assert.equal(after.sectionStyle[prop], baseline.sectionStyle[prop], `stock section ${prop}`);
  }
  assert.equal(after.snapshotSurfacePosition ?? after.surfaceStyle.position, "relative");
  const afterShot = path.join(EVIDENCE, "03-stock-viewer-with-ready-invisible-ocr.png");
  await page.screenshot({ path: afterShot });
  const afterDiff = screenshotDiff(beforeShot, afterShot);
  assert.ok(afterDiff.max <= 1, `ready invisible OCR must not alter pixels: ${JSON.stringify(afterDiff)}`);
  ok("stock appearance and geometry are unchanged after OCR ready", `pixel max diff=${afterDiff.max}`);

  const overlayInfo = await page.evaluate(() => {
    const viewer = window.__harness.current();
    const overlay = viewer.surface.querySelector(":scope > [data-its-overlay]");
    const token = overlay.querySelector(".dsh-its-token");
    const cs = getComputedStyle(overlay);
    const ts = getComputedStyle(token);
    const allButtons = [...document.querySelectorAll("button")].map((b) => b.textContent.trim());
    const imgRect = viewer.img.getBoundingClientRect();
    const sx = imgRect.width / viewer.img.naturalWidth;
    const sy = imgRect.height / viewer.img.naturalHeight;
    const samples = [...overlay.querySelectorAll(".dsh-its-token")].slice(0, 12).map((node) => {
      const r = node.getBoundingClientRect();
      const expectedLeft = imgRect.left + Number.parseFloat(node.style.left) * sx;
      const expectedTop = imgRect.top + Number.parseFloat(node.style.top) * sy;
      return { text: node.textContent, dx: Math.abs(r.left - expectedLeft), dy: Math.abs(r.top - expectedTop) };
    });
    return {
      tokenCount: overlay.querySelectorAll(".dsh-its-token").length,
      overlayPointer: cs.pointerEvents,
      overlayBackground: cs.backgroundColor,
      overlayBorder: cs.borderTopWidth,
      overlayShadow: cs.boxShadow,
      tokenPointer: ts.pointerEvents,
      tokenColor: ts.color,
      tokenFill: ts.webkitTextFillColor,
      tokenUserSelect: ts.userSelect,
      tokenCursor: ts.cursor,
      allButtons,
      samples,
    };
  });
  assert.ok(overlayInfo.tokenCount > 30, "English screenshot recognized");
  assert.equal(overlayInfo.overlayPointer, "none");
  assert.equal(overlayInfo.overlayBackground, "rgba(0, 0, 0, 0)");
  assert.equal(overlayInfo.overlayBorder, "0px");
  assert.equal(overlayInfo.overlayShadow, "none");
  assert.equal(overlayInfo.tokenPointer, "auto");
  assert.equal(overlayInfo.tokenColor, "rgba(0, 0, 0, 0)");
  assert.equal(overlayInfo.tokenFill, "rgba(0, 0, 0, 0)");
  assert.equal(overlayInfo.tokenUserSelect, "text");
  assert.equal(overlayInfo.tokenCursor, "text");
  assert.deepEqual(overlayInfo.allButtons, baselineButtons, "no OCR or custom menu buttons exist");
  assert.ok(overlayInfo.samples.every((sample) => sample.dx < 0.5 && sample.dy < 0.5));
  ok("overlay is transparent, tightly aligned, and adds no UI", `${overlayInfo.tokenCount} tokens`);

  const firstDiag = await diagnostics();
  assert.equal(firstDiag.jobsStarted, 1);
  assert.equal(firstDiag.cacheMisses, 1);
  assert.equal(firstDiag.recognitionsStarted, 1);
  assert.equal(firstDiag.recognitionsSucceeded, 1);
  assert.equal(firstDiag.controllersCreated, 1);
  assert.equal(firstDiag.errors, 0);
  assert.ok(firstDiag.cacheWrites >= 1);
  await assertOverlayTracksImage("initial overlay alignment");
  summary.observations.firstDiagnostics = firstDiag;
  ok("cold automatic OCR runs once, locally, and writes cache", JSON.stringify(firstDiag));

  // Native English selection + Ctrl+C.
  const englishTargets = await page.evaluate(() => {
    const tokens = [...document.querySelectorAll(".dsh-its-token")].map((node) => {
      const r = node.getBoundingClientRect();
      return { text: node.textContent, line: node.dataset.lineId, left: r.left, right: r.right, top: r.top, height: r.height };
    });
    const wanted = ["Offline", "OCR", "turns"];
    const start = tokens.find((token) => token.text === wanted[0]);
    const mid = start && tokens.find((token) => token.line === start.line && token.text === wanted[1]);
    const end = start && tokens.find((token) => token.line === start.line && token.text === wanted[2]);
    return { start, mid, end };
  });
  assert.ok(englishTargets.start && englishTargets.mid && englishTargets.end, "expected English tokens found");
  const yEn = englishTargets.start.top + englishTargets.start.height / 2;
  await page.mouse.move(englishTargets.start.left + 0.8, yEn);
  await page.mouse.down();
  await page.mouse.move(englishTargets.end.right - 0.8, yEn, { steps: 14 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const englishRaw = await page.evaluate(() => window.getSelection().toString());
  await page.keyboard.press("Control+c");
  await page.waitForTimeout(150);
  const englishClip = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(englishClip, normalizeCopiedText(englishRaw));
  assert.match(englishClip, /Offline OCR turns/);
  summary.observations.englishClipboard = englishClip;
  await page.screenshot({ path: path.join(EVIDENCE, "04-native-english-selection.png") });
  ok("native mouse selection + Ctrl+C copies recognized English", JSON.stringify(englishClip));

  // Second image: worker reuse + Chinese native selection.
  await page.evaluate(() => window.__harness.loadFixture("demo_chinese.png"));
  await readySelector();
  await page.waitForFunction(() => (window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__?.cacheWrites ?? 0) >= 2, null, { timeout: 15_000 });
  const secondDiag = await diagnostics();
  assert.equal(secondDiag.controllersCreated, 1, "same warm controller");
  assert.equal(secondDiag.recognitionsStarted, 2, "second image reused the warm worker");
  assert.equal(secondDiag.recognitionsSucceeded, 2);
  await assertOverlayTracksImage("Chinese fixture overlay alignment");
  const chineseTargets = await page.evaluate(() => {
    const tokens = [...document.querySelectorAll(".dsh-its-token")].map((node) => {
      const r = node.getBoundingClientRect();
      return { text: node.textContent, line: node.dataset.lineId, left: r.left, right: r.right, top: r.top, height: r.height };
    });
    const byLine = new Map();
    for (const token of tokens) {
      if (!/^[\u4e00-\u9fff]$/.test(token.text)) continue;
      if (!byLine.has(token.line)) byLine.set(token.line, []);
      byLine.get(token.line).push(token);
    }
    const candidate = [...byLine.values()].find((line) => line.length >= 6);
    return candidate ? { start: candidate[0], end: candidate[5], count: candidate.length } : null;
  });
  assert.ok(chineseTargets, "Chinese single-character tokens found");
  const yZh = chineseTargets.start.top + chineseTargets.start.height / 2;
  await page.mouse.move(chineseTargets.start.left + 0.8, yZh);
  await page.mouse.down();
  await page.mouse.move(chineseTargets.end.right - 0.8, yZh, { steps: 14 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const chineseRaw = await page.evaluate(() => window.getSelection().toString());
  await page.keyboard.press("Control+c");
  await page.waitForTimeout(150);
  const chineseClip = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(chineseClip.length > 0);
  assert.match(chineseClip, /[\u4e00-\u9fff]/);
  assert.equal(chineseClip, normalizeCopiedText(chineseRaw));
  assert.doesNotMatch(chineseClip, /[\u4e00-\u9fff] +[\u4e00-\u9fff]/, "no inserted CJK spaces");
  summary.observations.chineseClipboard = chineseClip;
  await page.screenshot({ path: path.join(EVIDENCE, "05-native-chinese-selection.png") });
  ok("native Chinese selection/copy works with no inserted spaces and worker reuse", JSON.stringify(chineseClip));

  // Reopen the first image: memory cache hit, no recognition launched.
  await page.evaluate(() => window.__harness.loadFixture("demo_screenshot.png"));
  await readySelector();
  const thirdDiag = await diagnostics();
  assert.ok(thirdDiag.cacheHits >= 1, "cache hit recorded");
  assert.equal(thirdDiag.recognitionsStarted, 2, "cache hit did not launch recognition");
  assert.equal(thirdDiag.controllersCreated, 1);
  await assertOverlayTracksImage("cached reopen alignment");
  summary.observations.cacheDiagnostics = thirdDiag;
  ok("reopening a recognized image uses cache without recognition", JSON.stringify({ cacheHits: thirdDiag.cacheHits, recognitionsStarted: thirdDiag.recognitionsStarted }));

  // Right-click a transparent OCR token: stock menu must open with original image actions.
  const tokenCenter = await page.evaluate(() => {
    const token = document.querySelector(".dsh-its-token");
    const r = token.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    return { x, y, hit: document.elementFromPoint(x, y)?.className, text: token.textContent };
  });
  assert.match(String(tokenCenter.hit), /dsh-its-token/);
  await page.mouse.click(tokenCenter.x, tokenCenter.y, { button: "right" });
  await page.getByRole("menu", { name: "Image actions" }).waitFor({ timeout: 3000 });
  const menuInfo = await page.evaluate(() => window.__harness.lastMenu);
  assert.equal(menuInfo.targetIsImage, true, "synthetic contextmenu was forwarded to the stock img target");
  assert.deepEqual(menuInfo.labels, ["Copy image", "Download", "Save as...", "Show in folder"]);
  const menuShot = path.join(EVIDENCE, "06-stock-context-menu-over-ocr-token.png");
  await page.screenshot({ path: menuShot });
  ok("right-click on OCR token opens the original stock image context menu", `token=${JSON.stringify(tokenCenter.text)}`);

  // Copy Image: clipboard must hold original image pixels, not OCR text.
  const originalPixels = await page.evaluate(async () => {
    const blob = await (await fetch("/fixtures/demo_screenshot.png")).blob();
    return window.__pixelHash(blob);
  });
  await page.getByRole("menuitem", { name: "Copy image" }).click();
  await page.waitForFunction(() => Boolean(window.__harness.lastCopyStatus), null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => window.__harness.lastCopyStatus), "written");
  const copied = await page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    const types = items.flatMap((item) => item.types);
    const imageItem = items.find((item) => item.types.includes("image/png"));
    if (!imageItem) return { types };
    const blob = await imageItem.getType("image/png");
    return { types, pixels: await window.__pixelHash(blob), size: blob.size };
  });
  assert.ok(copied.types.includes("image/png"), `clipboard types: ${JSON.stringify(copied.types)}`);
  assert.deepEqual(copied.pixels, originalPixels, "clipboard image pixels equal original image pixels");
  const copyLog = await page.evaluate(() => window.__harness.stockCopyLog.at(-1));
  assert.equal(copyLog.targetIsImage, true);
  assert.equal(copyLog.originalType, "image/png");
  assert.equal(copyLog.originalBytes, readFileSync(path.join(FIXTURES, "demo_screenshot.png")).length);
  summary.observations.copiedImagePixels = copied.pixels;
  summary.observations.clipboardTypes = copied.types;
  ok("Copy Image copies actual original image pixels, not OCR text", JSON.stringify(copied.pixels));
  await page.screenshot({ path: path.join(EVIDENCE, "07-after-stock-copy-image.png") });

  // Download Image from a token: exact original file bytes.
  await page.mouse.click(tokenCenter.x, tokenCenter.y, { button: "right" });
  await page.getByRole("menu", { name: "Image actions" }).waitFor({ timeout: 3000 });
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 5000 }),
    page.getByRole("menuitem", { name: "Download" }).click(),
  ]);
  const downloadedPath = path.join(RESULTS, download.suggestedFilename());
  await download.saveAs(downloadedPath);
  const originalBytes = readFileSync(path.join(FIXTURES, "demo_screenshot.png"));
  const downloadedBytes = readFileSync(downloadedPath);
  assert.equal(download.suggestedFilename(), "demo_screenshot.png");
  assert.ok(downloadedBytes.equals(originalBytes), "download is byte-identical to original image");
  summary.observations.downloadedBytes = downloadedBytes.length;
  ok("Download from token saves the original image byte-for-byte", `${downloadedBytes.length} bytes`);

  // Right-click an uncovered stock-image area still hits the stock image directly.
  const directPoint = await page.evaluate(() => {
    const viewer = window.__harness.current();
    const img = viewer.img;
    const r = img.getBoundingClientRect();
    const p = viewer.scrollport.getBoundingClientRect();
    const left = Math.max(r.left, p.left) + 4;
    const right = Math.min(r.right, p.right) - 4;
    const top = Math.max(r.top, p.top) + 4;
    const bottom = Math.min(r.bottom, p.bottom) - 4;
    for (let y = top; y <= bottom; y += 7) {
      for (let x = left; x <= right; x += 7) {
        if (document.elementFromPoint(x, y) === img) return { x, y };
      }
    }
    return null;
  });
  assert.ok(directPoint, "found uncovered image area");
  await page.mouse.click(directPoint.x, directPoint.y, { button: "right" });
  await page.getByRole("menu", { name: "Image actions" }).waitFor({ timeout: 3000 });
  const directMenu = await page.evaluate(() => window.__harness.lastMenu);
  assert.equal(directMenu.targetIsImage, true);
  assert.deepEqual(directMenu.labels, menuInfo.labels);
  await page.keyboard.press("Escape");
  await page.getByRole("menu", { name: "Image actions" }).waitFor({ state: "detached", timeout: 3000 });
  ok("right-click on uncovered image area remains direct stock behavior", JSON.stringify(directPoint));

  // Stock keyboard zoom shortcuts (plugin delegates to stock controls).
  await page.mouse.click(directPoint.x, directPoint.y);
  await page.keyboard.press("+");
  await page.waitForTimeout(180);
  let current = await page.evaluate(() => {
    const v = window.__harness.current();
    return { mode: v.section.dataset.documentZoomMode, percent: v.percentButton.textContent.trim(), zoom: v.section.style.getPropertyValue("--document-zoom") };
  });
  assert.equal(current.mode, "fixed");
  assert.equal(current.percent, "50%");
  // A pre-existing unrelated menu in the page must not confuse the shortcut's
  // selection of the stock zoom dropdown's own Fit width / 100% rows.
  await page.evaluate(() => {
    const unrelated = document.createElement("div");
    unrelated.id = "competing-menu";
    unrelated.setAttribute("role", "menu");
    unrelated.innerHTML = '<button type="button" role="menuitem">More models</button>';
    document.body.appendChild(unrelated);
  });
  await page.keyboard.press("0");
  await page.waitForFunction(() => window.__harness.current().section.dataset.documentZoomMode === "fit-width", null, { timeout: 3000 });
  await page.keyboard.press("1");
  await page.waitForFunction(() => window.__harness.current().percentButton.textContent.trim() === "100%", null, { timeout: 3000 });
  await page.evaluate(() => document.getElementById("competing-menu")?.remove());
  current = await page.evaluate(() => {
    const v = window.__harness.current();
    return { mode: v.section.dataset.documentZoomMode, percent: v.percentButton.textContent.trim() };
  });
  assert.equal(current.mode, "fixed");
  await assertOverlayTracksImage("keyboard 100% overlay alignment");
  ok("keyboard + / 0 / 1 drive the stock zoom store and overlay stays aligned", JSON.stringify(current));

  // Rotation R: stock img + overlay rotate together; repeat cycles back to exact stock styles.
  const beforeRotate = await assertOverlayTracksImage("before rotation");
  assert.ok(beforeRotate.img[2] > 1000);
  await page.keyboard.press("r");
  await page.waitForTimeout(180);
  let rotated = await assertOverlayTracksImage("rotation 90");
  assert.equal(await page.evaluate(() => window.__harness.current().img.style.transform), "rotate(90deg)");
  approx(rotated.img[2], beforeRotate.img[3], 0.2, "rotated width equals old height");
  approx(rotated.img[3], beforeRotate.img[2], 0.2, "rotated height equals old width");
  const rotationShot = path.join(EVIDENCE, "08-rotated-90-overlay-aligned.png");
  await page.screenshot({ path: rotationShot });
  await page.keyboard.press("r");
  await page.waitForTimeout(120);
  await assertOverlayTracksImage("rotation 180");
  assert.equal(await page.evaluate(() => window.__harness.current().img.style.transform), "rotate(180deg)");
  await page.keyboard.press("r");
  await page.waitForTimeout(120);
  await assertOverlayTracksImage("rotation 270");
  assert.equal(await page.evaluate(() => window.__harness.current().img.style.transform), "rotate(270deg)");
  await page.keyboard.press("r");
  await page.waitForTimeout(180);
  const resetRotation = await assertOverlayTracksImage("rotation reset");
  const rotationStyles = await page.evaluate(() => {
    const v = window.__harness.current();
    return { img: v.img.getAttribute("style"), surfaceWidth: v.surface.style.width, rotation: v.surface.dataset.dshItsRotation };
  });
  assert.ok(rotationStyles.img === null || rotationStyles.img === "", "no residual img inline style after rotation cycle");
  assert.equal(rotationStyles.surfaceWidth, "");
  assert.equal(rotationStyles.rotation, "0");
  approx(resetRotation.img[2], beforeRotate.img[2], 0.1, "width restored");
  ok("R rotates stock image + aligned overlay through 90/180/270 and restores stock styles", "4 turns cycle to 0");

  // Fullscreen F / Escape.
  await page.keyboard.press("f");
  await page.waitForFunction(() => window.__harness.current().section.dataset.dshItsFullscreen === "true", null, { timeout: 4000 });
  await page.waitForTimeout(250);
  const fullscreenInfo = await page.evaluate(() => {
    const v = window.__harness.current();
    return {
      native: document.fullscreenElement === v.section,
      fallback: v.section.dataset.dshItsFallbackFullscreen === "true",
      width: v.section.getBoundingClientRect().width,
      height: v.section.getBoundingClientRect().height,
      viewport: [innerWidth, innerHeight],
    };
  });
  assert.ok(fullscreenInfo.native || fullscreenInfo.fallback, "native fullscreen or safe fallback active");
  approx(fullscreenInfo.width, fullscreenInfo.viewport[0], 2);
  approx(fullscreenInfo.height, fullscreenInfo.viewport[1], 2);
  await assertOverlayTracksImage("fullscreen overlay alignment", 0.25);
  await page.screenshot({ path: path.join(EVIDENCE, "09-fullscreen-stock-viewer-and-ocr.png") });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => {
    const v = window.__harness.current();
    return !v.section.dataset.dshItsFullscreen && document.fullscreenElement === null;
  }, null, { timeout: 4000 });
  await page.waitForTimeout(220);
  await assertOverlayTracksImage("after fullscreen exit", 0.25);
  summary.observations.fullscreen = fullscreenInfo;
  ok("F enters fullscreen and Escape restores the stock pane with overlay aligned", JSON.stringify(fullscreenInfo));

  // Stock Ctrl+wheel zoom and stock drag panning over overflow, with overlay following.
  const beforeWheel = await geometry();
  const wheelPoint = await page.evaluate(() => {
    const v = window.__harness.current();
    const r = v.img.getBoundingClientRect();
    const p = v.scrollport.getBoundingClientRect();
    return {
      x: (Math.max(r.left, p.left) + Math.min(r.right, p.right)) / 2,
      y: (Math.max(r.top, p.top) + Math.min(r.bottom, p.bottom)) / 2,
    };
  });
  await page.mouse.move(wheelPoint.x, wheelPoint.y);
  for (let i = 0; i < 3; i += 1) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -500);
    await page.keyboard.up("Control");
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(220);
  const afterWheel = await assertOverlayTracksImage("Ctrl+wheel zoom", 0.2);
  assert.ok(afterWheel.img[2] > beforeWheel.img[2] * 2, "Ctrl+wheel zoomed in");
  const scrollBefore = await page.evaluate(() => {
    const p = window.__harness.current().scrollport;
    p.scrollLeft = Math.min(240, (p.scrollWidth - p.clientWidth) / 2);
    p.scrollTop = Math.min(220, (p.scrollHeight - p.clientHeight) / 2);
    return [p.scrollLeft, p.scrollTop];
  });
  await page.waitForTimeout(120);
  const panPoint = await page.evaluate(() => {
    const v = window.__harness.current();
    const imgRect = v.img.getBoundingClientRect();
    const p = v.scrollport.getBoundingClientRect();
    const left = Math.max(imgRect.left, p.left) + 10;
    const right = Math.min(imgRect.right, p.right) - 10;
    const top = Math.max(imgRect.top, p.top) + 10;
    const bottom = Math.min(imgRect.bottom, p.bottom) - 80;
    for (let y = top; y <= bottom; y += 9) {
      for (let x = left; x <= right; x += 9) {
        if (document.elementFromPoint(x, y) === v.img) return { x, y };
      }
    }
    return null;
  });
  assert.ok(panPoint, "uncovered panning point found at zoom");
  await page.mouse.move(panPoint.x, panPoint.y);
  await page.mouse.down();
  await page.mouse.move(panPoint.x - 60, panPoint.y - 40, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(160);
  const scrollAfter = await page.evaluate(() => {
    const p = window.__harness.current().scrollport;
    return [p.scrollLeft, p.scrollTop];
  });
  assert.ok(scrollAfter[0] > scrollBefore[0] + 20 && scrollAfter[1] > scrollBefore[1] + 10, `pan scroll ${scrollBefore} -> ${scrollAfter}`);
  await assertOverlayTracksImage("after stock panning", 0.2);
  await page.screenshot({ path: path.join(EVIDENCE, "10-zoomed-panned-overlay-aligned.png") });
  summary.observations.panScroll = { before: scrollBefore, after: scrollAfter };
  ok("stock Ctrl+wheel zoom and drag panning still work; overlay tracks image", `${scrollBefore} -> ${scrollAfter}`);

  // Arrow keys pan the stock scrollport.
  await page.evaluate(() => {
    const p = window.__harness.current().scrollport;
    p.scrollLeft = 120;
    p.scrollTop = 100;
  });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(100);
  const afterArrows = await page.evaluate(() => {
    const p = window.__harness.current().scrollport;
    return [p.scrollLeft, p.scrollTop];
  });
  assert.ok(afterArrows[0] >= 159 && afterArrows[1] >= 139, `arrow pan ${afterArrows}`);
  await assertOverlayTracksImage("after arrow keys", 0.2);
  ok("arrow-key panning remains available", JSON.stringify(afterArrows));

  // Stock floating zoom controls: hover reveal, zoom out, fit-width via stock dropdown.
  const sectionRect = await page.locator("[data-document-zoom-frame]").boundingBox();
  await page.mouse.move(sectionRect.x + sectionRect.width / 2, sectionRect.y + sectionRect.height - 10);
  await page.locator("[data-document-zoom-controls].visible").waitFor({ timeout: 3000 });
  const beforeControl = await geometry();
  await page.locator("[data-document-zoom-controls] button[aria-label='Zoom out']").click();
  await page.waitForTimeout(180);
  const afterOut = await assertOverlayTracksImage("stock zoom-out button", 0.2);
  assert.ok(afterOut.img[2] < beforeControl.img[2], "stock out button zoomed out");
  await page.mouse.move(sectionRect.x + sectionRect.width / 2, sectionRect.y + sectionRect.height - 10);
  await page.locator("[data-document-zoom-controls].visible").waitFor({ timeout: 3000 });
  await page.locator("[data-document-zoom-controls] button[aria-label='Choose zoom']").click();
  await page.getByRole("menuitem", { name: "Fit width" }).click();
  await page.waitForFunction(() => window.__harness.current().section.dataset.documentZoomMode === "fit-width", null, { timeout: 3000 });
  await page.waitForTimeout(220);
  await assertOverlayTracksImage("stock fit-width control", 0.2);
  ok("stock hover-revealed zoom controls remain visible, clickable, and aligned", "zoom-out and Fit width");

  // Live pane resize must keep the transparent overlay attached to the stock image.
  const beforeResize = await geometry();
  await page.evaluate(() => {
    document.getElementById("sidebar").style.width = "640px";
  });
  await page.waitForTimeout(350);
  const afterResize = await assertOverlayTracksImage("stock pane resize", 0.25);
  assert.ok(afterResize.img[2] > beforeResize.img[2] + 20, "stock fit-width followed the wider pane");
  await page.evaluate(() => {
    document.getElementById("sidebar").style.width = "";
  });
  await page.waitForTimeout(350);
  await assertOverlayTracksImage("stock pane resize restored", 0.25);
  ok("overlay follows a live stock pane width change", `${beforeResize.img[2].toFixed(1)} -> ${afterResize.img[2].toFixed(1)} px`);

  // Empty image: OCR silent and no overlay/UI.
  await page.evaluate(() => window.__harness.loadFixture("no_text.png"));
  await page.waitForFunction(() => window.__harness.current().surface.dataset.dshItsOcrStatus === "empty", null, { timeout: 60_000 });
  const emptyState = await page.evaluate(() => {
    const v = window.__harness.current();
    return { overlay: v.surface.querySelectorAll("[data-its-overlay]").length, buttons: [...document.querySelectorAll("#sidebar button")].map((b) => b.textContent.trim()) };
  });
  assert.equal(emptyState.overlay, 0);
  assert.deepEqual(
    emptyState.buttons.map((label) => (/^\d+%$/.test(label) ? "<zoom-percent>" : label)),
    baselineButtons.map((label) => (/^\d+%$/.test(label) ? "<zoom-percent>" : label)),
  );
  ok("image with no text stays visually stock and silent", "status=empty, no overlay, no extra UI");

  // Diagnostic globals and cache persistence across a real page reload (IndexedDB).
  const finalDiag = await diagnostics();
  summary.observations.finalDiagnostics = finalDiag;
  assert.equal(finalDiag.errors, 0);
  const page2 = await context.newPage();
  page2.on("pageerror", (error) => console.log("PAGE2 ERROR", String(error)));
  await gotoHarness(page2, `${baseUrl}?fixture=demo_screenshot.png&plugin=1`);
  await page2.evaluate(() => window.__harness.initialReady);
  await page2.waitForFunction(() => Boolean(window.__harness.current()?.surface.querySelector("[data-its-overlay]")) && window.__harness.current().surface.dataset.dshItsOcrStatus === "ready", null, { timeout: 30_000 });
  const reloadDiag = await page2.evaluate(() => ({ ...window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__ }));
  assert.ok(reloadDiag.cacheHits >= 1, "persistent cache hit after reload");
  assert.equal(reloadDiag.recognitionsStarted, 0, "no OCR worker/recognition on persistent cache hit");
  assert.ok(reloadDiag.cacheMisses === 0);
  summary.observations.reloadDiagnostics = reloadDiag;
  await page2.close();
  ok("reload hits persistent IndexedDB cache and launches no recognition", JSON.stringify(reloadDiag));

  assert.equal(await page.evaluate(() => window.__harness.current().surface.dataset.dshItsOcrStatus), "empty");
  ok("all stock-viewer + invisible OCR browser checks passed", `${passed} checks`);
} catch (error) {
  console.error("E2E FAILURE:", error?.stack || error);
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
