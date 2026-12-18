# Verification report — `dsh-image-text-select@0.1.0`

Verified on **2026-12-18 (Asia/Hong_Kong)** against **DSH Desktop `0.3.0-rc.4`** and its built-in Web UI runtime. The plugin was installed, enabled, and exercised in an active `desktop` profile on a Windows test machine.

> This public report intentionally omits machine-specific paths, process IDs, listener ports, profile backups, and the private verification screenshots. Those local-only artifacts are not included in the GitHub repository or npm package.

## 1. Artifacts and environment

| Item | Result |
|---|---|
| Plugin | `dsh-image-text-select@0.1.0`, MIT; external DSH host + client bundle, no core edits |
| Runtime | DSH Desktop `0.3.0-rc.4`; packaged runtime Node `24.22.3` |
| OS / system Node / npm | Windows, system Node `v24.14.0`, npm `11.9.0` |
| E2E browser | Microsoft Edge `159.0.4402.55` (headless Playwright `playwright-core@1.66.1`) |
| OCR engine | `tesseract.js@7.0.0`, `tesseract.js-core@7.0.0` (relaxed-SIMD, SIMD, scalar LSTM files bundled), `eng` + `chi_sim` `4.0.0_best_int` |
| Built client | `lib/client.js`, 142,774 bytes, SHA-256 `5c606d05501b26959affd819a9c9ac09f3708178e44ab501c92ac21fe3a7c2ca`; only platform module required: `react` |
| Runtime provenance | `assets/runtime-manifest.json`, `assets/build-info.json`, `THIRD_PARTY_NOTICES.md` |
| Package shape | self-contained host/client bundles, six OCR runtime/model files, license/notices/docs; no tests, dev harness, `node_modules`, source, caches, or source maps |
| Active profile | local `desktop` profile; package dependency pointed at the local release tarball and bundle list included `dsh-image-text-select` |
| Pre-install backup | timestamped local backup outside `node_modules`; not published |

`app.asar` and installed DSH packages were only read, never written, unpacked in place, or repacked.

### Offline asset SHA-256 (also enforced by build copy check)

| File | Bytes | SHA-256 |
|---|---:|---|
| `runtime/worker.min.js` | 111,307 | `576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d` |
| `runtime/tesseract-core-relaxedsimd-lstm.wasm.js` | 3,905,767 | `861a536cf9ef8e63cb644d57bab39c388f37f7d6b6f60024b741c5f6b39a59b3` |
| `runtime/tesseract-core-simd-lstm.wasm.js` | 3,899,472 | `c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38` |
| `runtime/tesseract-core-lstm.wasm.js` | 3,896,484 | `eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680` |
| `lang/eng.traineddata.gz` | 2,952,873 | `45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91` |
| `lang/chi_sim.traineddata.gz` | 1,718,768 | `b8a23f10c7de500891eb458a8adc9cc58ab7f242f08b7d149f5e9aea4ad5db7c` |

## 2. Build and unit tests — PASS

Commands: `npm install`, `npm run build`, `npm test`, `npm run pack:local`.

- Build regenerated host/client bundles, allowed runtime files, and manifest. Client uses a classic `window.__ModuleLoader__.load({id:"dsh-image-text-select", factory})` wrapper around esbuild CJS; only `require("react")` remains external/host-provided.
- Unit tests: **30/30 passed** (`node --test test/unit/*.test.mjs`).
- Coverage: forked viewer geometry/fit/pan/rotation; OCR dimension preservation/downscale; bbox scaling and clamping with odd factors; vertical line clipping; CJK/Latin spacing and copied-text normalization; temporary-textarea clipboard fallback; SHA-256 vectors, binary lengths, and non-Web-Crypto fallback; cache-key sensitivity, LRU/mismatch/eviction/validation; ModuleLoader registration (one renderer, one keyed slot, no chat-lightbox override); authenticated prefix route; allow-list GET/HEAD/304/HEAD/traversal/405 behavior; captured Tesseract v7 blocks → NormalizedResult v1; CJK symbol splitting; low-confidence punctuation-noise filtering without hiding words.

## 3. Browser E2E — PASS 32/32

Command: `node test/browser/e2e.mjs` (Microsoft Edge headless via `playwright-core`). It runs the actual built client script, actual host `assetResponse`, real bundled Tesseract WASM worker/models, viewer UI, and real browser native selection/clipboard.

**Result: 32/32 checks, 0 failed groups, exit 0.** Local reports and screenshots were generated under git-ignored `test-results/` and `evidence/browser/`.

### Workflow highlights

- Lazy behavior: opening the PNG showed image and OCR bar in idle/browse; zero OCR asset requests and zero overlay tokens before **Select text**.
- Cold English OCR `demo_screenshot.png` (1180×520): **683 ms** click→ready in the final run. Observer captured `preparing` (`Preparing OCR… 0–100%`), `recognizing` (`Recognizing… 0, 14, 29, 43, 57, 100%`), then `ready`. 46 tokens, confidence 95, normalized text exactly matched the 5-line transcript (CER 0).
- Network: exactly four runtime asset requests, all HTTP 200 under `/_dsh-image-text-select/assets/`: `runtime/worker.min.js`, `runtime/tesseract-core-relaxedsimd-lstm.wasm.js`, `lang/eng.traineddata.gz`, `lang/chi_sim.traineddata.gz`. No external request from page code; harness server logs and page requests agreed.
- IndexedDB `dsh-image-text-select` / `ocr-results` stored normalized result keyed by real SHA-256 `e40742d2…`, schema, engine/version, languages, preprocessing, maxDim, and config. DOM token count/text/left/top/font-size matched all 46 normalized bboxes; transforms were finite `scaleX(...)`.
- Real mouse-drag native selection + `Ctrl+C` exact clipboard: single word `pixels`; sentence `Offline OCR turns the pixels in this sidebar preview into real text.`; partial token `prev`; multi-line selection (105 chars, newline retained); Chinese line; mixed `Ctrl+C` line. Copy all exact for English (257 chars), Chinese (96 chars), and mixed. Copy button displays `Copied`/`已复制`.
- Chinese UI: localized labels `选择文字`, `完成`, `复制全部`, `已复制`; 82 per-character spans; native Chinese selection has no inserted spaces; full Chinese and mixed demo transcripts exact.
- Zoom: frame and token scaled **1.25×**; token/frame ratio deviation under 2%; normalized center drift ≈3.4e-8. A zoomed line selection copied only the visible token portion cleanly. Done cleared selection, restored browse drag/pan, tokens `pointer-events:none`; Fit reset; mode changes/zoom did not relaunch OCR.
- Reload cache: full page reload then Select → ready in **35 ms** vs 683 ms cold, zero OCR asset requests, zero worker launch, all 46 spans restored. Copy all after cache hit remained exact.
- Forced failure: first worker asset returned 503 → error message + **Retry**, image stayed ready, Select off, Copy all off. Retry created a fresh worker, recovered, and copied exact text. Corrupt bytes → decode error, OCR actions disabled, OCR idle.
- Slow-asset/race test (350 ms per asset): busy button disabled, second programmatic click produced no duplicate worker; switching images discarded old work. New image stayed idle with zero tokens/records after 1.1 s; recognizing it then stored only its own 1040×310 record. No uncaught page errors.
- Original fixture SHA-256 values unchanged after browser operations.
- Console: no uncaught page errors; only classified Tesseract v7 native diagnostics: eight `Warning: Parameter not found: …` names at initialization and `Estimating resolution as 278`. They are benign engine `console.error`/stderr lines, not plugin exceptions or failed requests.

### Fixture matrix (real bundled WASM worker)

| Fixture | State | Conf. | Lines | Tokens | CER vs transcript | Observation |
|---|---|---:|---:|---:|---:|---|
| `bmp_sample.bmp` | ready | 94 | 2 | 7 | 0.0% | BMP format |
| `code_label.png` | ready | 92 | 4 | 13 | 0.0%* | code punctuation kept; leading indentation normalized away |
| `dark_mode.png` | ready | 95 | 3 | 20 | 0.0% | light-on-dark |
| `demo_chinese.png` | ready | 92 | 5 | 82 | 0.0% | 1380×520 Chinese, exact; per-char spans |
| `demo_mixed.png` | ready | 91 | 4 | 68 | 0.0% | 1560×390 mixed, exact including `Ctrl+C`, `eng`, `chi_sim` |
| `demo_screenshot.png` | ready | 95 | 5 | 46 | 0.0% | main English evidence |
| `en_paragraph.png` | ready | 95 | 4 | 33 | 0.0% | English paragraph |
| `exif_rotated.jpg` | ready | 95 | 3 | 8 | 0.0% | Orientation=6; displays upright 640×340; boxes map to displayed orientation |
| `mixed_zh_en.png` | ready | 92 | 4 | 45 | 3.3% | compact small print: `Tesseract.js`→`Tesseractjs`, punctuation/space diffs |
| `no_text.png` | empty | 58 raw | 0 | 0 | 0.0% | punctuation-only `@、` noise filtered; no overlay/Copy all; image visible |
| `phone_tall.png` | ready | 95 | 14 | 44 | 0.0% | 1080×2400 tall mobile-like screenshot |
| `rotated_scan.png` | ready | 95 | 2 | 12 | 0.0% | 4° tilt handled by default primary pass |
| `simple_table.png` | ready | 93 | 4 | 25 | 1.3% | default pass empty → automatic PSM 3 retry; `notes.jpg`→`notes,jpg`; columns collapsed to single spaces |
| `tiny_text.png` | ready | 83 | 3 | 16 | 1.1% | deliberate 13 px degradation; lowercase `s` misread |
| `transparent.png` | ready | 95 | 2 | 6 | 0.0% | transparent RGBA composited on white for OCR |
| `webp_sample.webp` | ready | 94 | 2 | 7 | 0.0% | WebP format |
| `wide_large.png` | ready | 95 | 3 | 14 | 0.0% | 3400×820 → OCR input 2800×675; scaleX 1.2142857 / scaleY 1.2148148; mapped token right 978.7 original px |
| `zh_paragraph.png` | ready | 91 | 4 | 51 | 1.9% | final sentence `。` omitted by chi_sim; rest matches |

\* CER ignores whitespace for readability; code indentation is not preserved by line normalization. Per-fixture OCR time in the final matrix was **340–624 ms** on the desktop test machine; not a phone performance claim.

### Mobile-width emulation (not real phone proof)

Tested **390×844** and **360×800** Chromium contexts with `isMobile:true, hasTouch:true, deviceScaleFactor:2`:

- At 390 px Chinese UI: OCR bar height 73.84 px, two 93×38 px controls (targets ≥36 px); page/toolbar `scrollWidth == clientWidth`; no horizontal overflow. Touch tap Select → OCR ready; tap Copy all → exact Chinese transcript.
- Native-style mouse selection rendered blue highlight at emulated width.
- At 360 px: controls 69/81 px wide ×38 px high (`完成` / `已复制` when copied), both toolbars fit 360 px, zero overflow.
- **Real phone confirmation remains pending.** No iPhone Safari or Android Chrome hardware was accessible in this session. Long-press handle dragging and the native iOS Copy sheet are not proven by Chromium emulation; see §6.

## 4. Real DSH Desktop `0.3.0-rc.4` integration — PASS

Installed with the packaged CLI:

```powershell
dsh plugin --profile desktop add .\dist\dsh-image-text-select-0.1.0.tgz
```

Install exit code 0; lockfile supply-chain policy passed; pnpm added `dsh-image-text-select 0.1.0`. DSH printed a pre-existing incompatibility notice for unrelated `dsh-ops@0.5.8`; it was left untouched and already showed **Not running** in the installed-plugin UI. No exemption, other plugin, or core file was changed.

Profile changes before/after backup were limited to `package.json` (dependency + bundle tail) and `pnpm-lock.yaml`; `cordis.patch.yml` and other profile config were unchanged. After a full Desktop relaunch, the plugin loaded in the active profile. Private local CUA captures documented these observations:

- Right sidebar showed our OCR bar (`Select text`, `Copy all`, `OCR idle · runs locally`), then after click **Done** and `Text ready · drag to select` over the image.
- Real Desktop native selection highlighted the full English sentence in blue including punctuation. Windows clipboard readback matched **68 characters** exactly.
- Real Desktop **Copy all** wrote the complete **257-character** five-line English transcript to the Windows clipboard; CRLF→LF normalized comparison was exact.
- On `demo_chinese.png`, real Desktop mouse selection highlighted large Chinese glyphs; `Ctrl+C` wrote exactly `片文字选` (4 chars, no whitespace).
- Real Chinese **Copy all** wrote **96 characters**; clipboard matched `test/fixtures/demo_chinese.png.txt` exactly, with zero single-space insertions between adjacent Han characters.
- After Done returned Browse mode, the zoom control updated **39% → 49%** and the image enlarged.
- DSH's viewer-choice menu listed **Image Text Select ✓** and built-in **Image**. Selecting **Image** rendered the native viewer with no OCR bar.
- Reselecting our viewer gave idle state; Select returned ready immediately from local cache.
- On shapes-only `no_text.png`, status was **No text found**, image stayed visible, and both OCR actions were disabled.
- Plugins page showed `dsh-image-text-select` enabled; toggling off restored native preview live; toggling on restored our viewer live. Final state was enabled.

### Verification-method limitation (not a plugin defect)

CUA system-input approval was unavailable, and window-directed drag messages did not produce Chromium text selection in the Electron window. Real Desktop highlight/copy therefore used native mouse click anchor + Shift-click extension (+ Shift+End). True press-move-release mouse drag, two-line drag, partial-token drag, and drag after zoom were exercised with trusted Chromium mouse input in §3's Playwright E2E using the exact built bundle. Both are native browser Selection; the plugin injects no synthetic mouse-selection code.

## 5. Privacy / security evidence

- Client and host source include no telemetry, analytics, cloud OCR/API calls, API keys, or external asset URLs used at runtime. Tesseract receives plugin-route `workerPath`, directory `corePath`, and `langPath`; observed requests were local only.
- The browser route is same-origin in both carriers: Desktop `dsh-app://app` forwards non-shell paths with its private cookie, and the client resolves `document.baseURI` relative URLs. Client code never reads or embeds a Desktop private cookie/token.
- Host route unit tests cover `auth:'required'`, GET/HEAD only, exact six-file allow-list, 304 on strong/weak ETag, HEAD headers, unknown files, directory path, encoded traversal, encoded slash/backslash, and POST 405. The responder reads only a manifest-selected bundled file into a Response body.
- Only normalized result JSON (not pixels) is persisted in IndexedDB; private-mode/quota errors are swallowed and OCR still works from memory. OCR text renders strictly via text nodes.
- Published artifacts exclude profile backups, screenshots, test logs, local paths, and environment files. The public release contains only source, synthetic fixtures, built runtime assets, and sanitized documentation.

## 6. Honest limitations and remaining external check

1. **Real phone hardware only:** confirm on iPhone Safari and Android Chrome connected to DSH Web over a local network/tunnel: tap Select, long-press a word, adjust both native selection handles, tap native **Copy**, then **Copy all**. Touch emulation verifies layout, ≥36 px controls, no overflow, touch taps, and offline WASM; it cannot prove iOS handle hit testing or its Copy sheet.
2. **OCR is best effort, not perfect:** compact/very small mixed text showed 3.3% CER; a ruled table misread one filename dot as a comma (1.3% CER); deliberately tiny text degraded; `chi_sim` occasionally drops final punctuation or confuses similar punctuation. Handwriting, decorative fonts, blur, perspective, vertical/curved text, and sub-10px glyphs are outside the accuracy promise. Code indentation/table column spacing are normalized, not reconstructed.
3. **Real-desktop network/console panels were not instrumented.** Offline/local-route behavior is verified by harness request capture plus the installed host-route/WebServer integration succeeding in real DSH Desktop.
4. **No host OCR accelerator or second OCR engine** was added; measured browser WASM latency was sub-second on the desktop test class for clear fixtures.
5. To undo completely, remove `dsh-image-text-select` through DSH's plugin manager/CLI or restore the profile files from the pre-install backup, then restart. Live disabling restored native preview without restart; final state was re-enabled and confirmed.
