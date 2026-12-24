# Verification

## v0.5.1 — DSH Desktop 0.3.0-rc.5 compatibility re-verification (latest)

Verified on **2026-12-24** against the installed **DeepSeek Harness Desktop 0.3.0-rc.5**. Settings reported `Current version: 0.3.0-rc.5`; the isolated Desktop renderer identified itself as `@deepseek-ai/dsh-desktop/0.3.0-rc.5`, Chrome 152.0.7977.169, Electron 44.11.5. No DSH core file, `app.asar`, or active profile was modified. Runtime code is unchanged from v0.5.0; v0.5.1 updates compatibility metadata, version strings, and documentation.

### Automated baseline

- `npm test` — **69 passed**.
- `npm run test:e2e` — **58 passed**: 21 stock-viewer checks, 14 downloadable-language checks, and 23 missing-language offer checks, all against real Edge, Tesseract workers, and the plugin's built host responders.
- `npm run pack:local` — rebuilt and packed the final **v0.5.1** tarball; package contents and checksum are recorded in local `dist/` evidence.

### Actual rc.5 Desktop acceptance

The packed v0.5.0 artifact (same runtime as v0.5.1) was installed into an isolated profile at `test-results/rc5-desktop-v0.5.0/` with its own `DSH_HOME`, Electron user-data directory, and disposable workspace. The real **DeepSeek Harness.exe** was started in app mode and observed through its renderer DevTools session; this was not the browser harness.

1. **Plugin load and Settings:** the Plugins page listed `dsh-image-text-select`; its OCR diagnostics global existed on the real app page. **Settings → OCR Languages** rendered the complete management section outside the stock viewer. The five checkboxes were: English active (`checked`), Chinese active (`checked`), offer missing packs (`checked`), automatic download (`unchecked`), and activate after download (`checked`) — the documented defaults.
2. **Bundled OCR, native selection, and copy:** opened `en_paragraph.png` in the real stock right-sidebar **Files** tab. Automatic OCR produced 33 tokens with the exact fixture transcript, `recognitionsSucceeded: 1`, `errors: 0`, and no offer/detection work. The transparent overlay's measured rectangle exactly matched the stock image rectangle (`x 716`, `y 389.0357`, `width 551.4286`, `height 159.0625` CSS px), and the stock viewer still had exactly three zoom buttons. A real mouse drag over the first four tokens produced `Offline OCR turns pixels`; Ctrl+C placed the same text on the clipboard.
3. **Shared missing-language Toast:** opened `japanese_paragraph.png`. `detectionsStarted: 1`, `detectionsSucceeded: 1`, `offersShown: 1`; DSH rendered one body-portaled `role="alert"` Toast **not inside the stock image viewer**, with `Download & activate`, `Not now`, and `Don't ask again for Japanese`. The viewer retained three stock zoom controls, and host status still had only bundled `eng` + `chi_sim` with no pack installed before the click. This exercised the real shared `@deepseek-ai/dsh-client-ui-primitives/client` Toast and `shell.overlay` slot in rc.5.
4. **Verified download, activation, and live re-OCR:** clicked **Download & activate** in the real Toast. The pack downloaded from the pinned HTTPS source; host state recorded `jpn` installed at **2,030,256 bytes**, SHA-256 `2b63ebfbf1484de4a08ce53b29ef98a1c17658a93cbd38acb665d7d316d0be88`, with `active: ["eng","chi_sim","jpn"]` and all preferences preserved. In the same renderer, the plugin reported `offersAccepted: 1`, `languageChanges: 1`, `controllersCreated: 1`, `recognitionsSucceeded: 3`, and `errors: 0`. The already-open fixture was re-recognized without reopening: 101 Japanese tokens appeared (`日本語のテキストをローカルで認識します。…`), the Toast was gone, and the stock viewer still had three zoom controls.
5. **Final v0.5.1 package upgrade and restart:** upgraded the same isolated profile to `dist/dsh-image-text-select-0.5.1.tgz` and relaunched the real rc.5 Desktop app. Installed package metadata reported `0.5.1` with both `0.3.0-rc.4` and `0.3.0-rc.5` mapped to `compatible`. The existing Japanese pack and preferences survived unchanged; the stock Japanese image was restored and v0.5.1 mounted its 101-token selectable overlay from cache with `activeLanguages: ["eng","chi_sim","jpn"]`, `overlaysMounted: 1`, `errors: 0`, no offer, and three stock zoom controls.

Local evidence: `test-results/rc5-desktop-v0.5.0/desktop-english-summary.json`, `desktop-offer-summary.json`, `desktop-v051-after-upgrade-summary.json`, `dsh-home/cache/dsh-image-text-select/language-packs/state.json`, and the verified cached model file. Raw screenshots, profiles, models, and test logs remain local and are not committed or published.

### Scope of this re-verification

- The real-app journey above covered plugin loading, Settings, bundled English + Chinese OCR, geometry, native selection/copy, local OSD, shared Toast actions, real network download, atomic activation, and immediate Japanese re-OCR. Korean/Russian, failure/cancel, silent auto mode, reload/offline persistence, and Simplified Chinese copy remain covered by the 58-check automated matrix rather than being re-exercised individually in the rc.5 window.
- Test-environment note: Playwright **headless** Edge 159 against the real rc.5 Web server stalled partway through large `resource` responses during exploratory probing. Normal **headed** Edge 159 fetched the full 2.95 MB model intact, and actual Desktop rc.5 completed OCR, OSD, model loading, and download/activation. The committed 58-check E2E therefore remains the browser regression suite; the real Desktop run is the rc.5 acceptance gate.

## Historical record: v0.5.0 missing-language detection and opt-out offers (2026-12-20)

Verified on **2026-12-20** against **DSH Desktop 0.3.0-rc.4 / DSH Web 0.3.0-rc.4**. No DSH core file or `app.asar` was modified. Raw screenshots, logs, downloaded test models, and measurement JSON remain local verification artifacts; they are not committed and are not part of the npm package.

## 0. Baseline

The work started from the clean v0.4.2 release worktree (`0358115`, package `dsh-image-text-select@0.4.2`, 52 unit checks, 35 real-Edge checks). v0.5.0 is a backward-compatible feature release: existing installed/active language state remains readable, and old state without the new fields migrates to `offerMissingLanguagePacks: true`, `autoDownloadDetected: false`, and `declinedLanguageOffers: []`.

## 1. Automated results

### Unit / bundle / host — 69 passed

`npm test` runs 69 checks: the existing 52 checks are unchanged and green, and 17 new checks live in `test/unit/language-offers.test.mjs`.

- **Defaults/migration/validation:** fresh manager state and `defaultLanguageSnapshot` expose offers on / auto off / declined `[]`; a legacy state missing all new fields rewrites them safely; only explicit booleans opt out/in; malformed types fall back; declined codes are filtered to downloadable catalog codes, deduped, canonicalized, and preserved across manager restarts, manual install/activation/removal; corrupt JSON is quarantined and resets defaults.
- **Management API:** `status` exposes the new fields; `POST preferences` accepts partial boolean subsets, rejects non-booleans/empty bodies with `INVALID_SETTING` without mutation, and preserves unrelated fields; `POST decline {code}` enforces same-origin, rejects bundled/unknown codes, persists permanently, and is idempotent; invalid `download` intent → 400 `INVALID_REQUEST`; no request accepts a URL/path.
- **Settings store:** normalizes defaults/explicit values/malformed values and declined filtering; `setOfferMissingLanguagePacks`, `setAutoDownloadDetected`, `setActivateAfterDownload`, partial `setPreferences`, `acceptOffer`, `autoDownload`, manual `download`, and `declineOffer` post the expected typed actions/bodies; invalid local preferences/codes are rejected before posting; manual download keeps its original request format.
- **Script mapping and poor-OCR gate:** Japanese/Korean/Cyrillic and kana/Hangul aliases map with confidence `>= 0.5`; Han-only, Latin, unknown, null, missing/NaN confidence, and below-threshold scores produce no offer; boundary cases are inclusive at 0.5. Clean high-confidence tokens and empty/no-text passes (`tokenCount < 1`) are skipped; low-confidence token sets (e.g. mean 20–60) trigger detection; threshold boundaries at 70 are checked.
- **OsdDetector lifecycle:** with a fake worker it verifies `osd`, `OEM.TESSERACT_ONLY` (Legacy), authenticated asset paths (`runtime/worker.min.js`, `runtime/`, `lang/`), `gzip`, `cacheMethod: none`, `workerBlobURL: false`; successful `worker.detect()` is returned and the worker terminated; failure, timeout, and cancellation reject with `OsdError` and terminate the worker; jobs are cleaned up and a disposed detector rejects.
- **Offer center state machine:** bundled/installed-inactive/active/downloading/declined codes are ineligible; same-code images coalesce into the currently visible offer; a different code defers and appears after `Not now`; `Not now` sends no download, snoozes the code session-wide, and does not persist a decline; opt-out immediately clears visible/queued offers and reports the disabled state; timeout/same-key dedupe vs changed active-language fingerprint; installing/activating the origin withdraws the offer without action. Accept dismisses immediately, calls only `acceptOffer`, suppresses later candidates for the session, and a rejected accept increments `offerErrors` without another offer/auto/manual fallback. Decline calls only `declineOffer`, suppresses the code, and a later snapshot/session sees the persisted decline. Auto mode requires both offers and auto enabled, never shows a Toast, blocks duplicates and declined codes, and an auto-start rejection never loops.
- **Copy and UI:** English and Simplified Chinese dictionaries are key-complete; offer copy contains the automatic-guess disclaimer, OCR activation statement, pack size, and exact actions; management UI renders the Ask checkbox checked by default, the auto tick unchecked/enabled, disables auto when Ask is off while preserving its stored state, and renders matching English/Chinese labels outside the viewer.
- **Host one-shot/cancel/failure/auto semantics:** `offer` intent installs + activates atomically with `activateAfterDownload: false` and preserves that manual preference; already-installed explicit accept activates without network; failed/cancelled accepts never install/activate and clean temp/pack files; successful retry after cancel works; `auto` intent is rejected unless both prefs are enabled and the code is undeclined; auto commits install + activation; unchecking auto or offers cancels an in-flight auto job without activation/temp leftovers; a manual in-flight job continues after opt-out and follows `activateAfterDownload`.
- **Assets/routes:** allow-list contains `lang/osd.traineddata.gz` (4,320,130 bytes, SHA-256 `be028dda…`) and the three Legacy core variants; OSD is not a catalog code and the catalog model route returns 404 for `osd.traineddata.gz`.

### Real-Edge browser E2E — 58 passed checks

`npm run test:e2e` runs all three real-Edge suites: **21** original stock-viewer checks, **14** existing downloadable-language checks, and **23** new missing-language offer checks. No regression was observed in the existing suites.

#### Original stock-viewer suite: 21 passed

Silent preparing/recognizing/ready pixel parity, stock DOM/transparent overlay, cold/warm OCR/cache/worker reuse, native English/Chinese copy, stock right-click menu with pixel/byte identity, zoom/rotation/fullscreen/pan, resize, no-text silence, and reload cache persistence all remain green. Clean/no-text fixtures report `detectionsStarted: 0` and `offersShown: 0`.

#### Downloadable-language suite: 14 passed

The pinned German download/cancel/failure/checksum/retry/activation, opt-out, reload persistence, disabled activation, inactive reinstall, offline manual activation, German copy, language-set cache isolation, cold offline German, and remove/fallback checks remain green.

#### Missing-language offer suite: 23 passed

The suite uses real Edge, the built client/host responders, real OSD + Legacy core assets, the real Tesseract OSD/OCR workers, real Japanese/Korean/Russian fixture images, pinned test-only Japanese/Korean/Russian model bytes behind the deterministic CDN emulator, and a body-portaled Toast test double with the shared primitive's prop/role contract.

1. Fresh Settings: Ask checkbox checked, auto unchecked/enabled, activation checked; host state `offers=true auto=false declined=[] active=eng+chi_sim`; 0 upstream requests.
2. Default Ask on Japanese: exactly one Toast, body-portaled (not inside stock viewer), stock zoom controls still exactly three; copy has automatic-guess disclaimer, 1.9 MB, OCR activation wording, and all three actions; 0 model requests; OSD and Legacy core assets fetched 200 from the authenticated local asset route.
3. Unchecking Ask: Toast withdrawn immediately, auto tick disabled, host offers=false, active still `eng+chi_sim`, no installed pack, 0 upstream requests.
4. With opt-out persisted, Korean/Russian fixture loads add zero detections, zero offers, and zero requests.
5. Fresh browser context with persisted opt-out: Japanese/Korean/Russian fixtures produce `detectionsStarted=0`, `offersShown=0`, and 0 requests.
6. Not now: no download, no decline persisted, active unchanged, upstream 0; `offersSnoozed=1`.
7. Reloading same Japanese image in-session: no second Toast, `offersShown` stays 1, detection cache hit, upstream 0.
8. Don't ask again for Japanese: Toast dismissed, no model request, host `declinedLanguageOffers=["jpn"]` persisted, active unchanged.
9. Renderer reload: declined Japanese remains suppressed, no Toast, no request.
10. Manual Download button for declined Japanese still installs/activates; `declinedLanguageOffers` remains `["jpn"]`; upstream 1.
11. Clean English `eng+chi_sim` fixture: zero language detection and zero offers.
12. Accepting Japanese with `activateAfterDownload` unchecked: offer intent downloads via verified pipeline (2030256 bytes, SHA-256 `2b63ebfb…`), activates `eng+chi_sim+jpn` despite manual activation off, re-OCRs the displayed image (recognitionsStarted increased, controller reused), overlay contains recognized Japanese tokens, and no Toast remains.
13. Renderer reload: no second offer; active set reused; upstream remains 1.
14. Full host restart (new host process/origin on the same durable cache) + fresh browser context + offline: active `eng+chi_sim+jpn`, cold OCR succeeds once with empty IndexedDB, 0 upstream requests, no second offer.
15. Korean accept: real pipeline 1572336 bytes, active `eng+chi_sim+kor`, re-OCR recognized Korean, controller reused, no Toast.
16. Korean reload/offline fresh context: no second offer, no re-download, OCR works.
17. Russian accept: real pipeline 2679598 bytes, active `eng+chi_sim+rus`, re-OCR recognized Russian, controller reused, no Toast.
18. Russian reload/offline fresh context: no second offer, no re-download, OCR works.
19. Offer failure: row shows **Download failed** + server error + Retry; no install/activation/temp/pack, upstream 1, no Toast loop after 1.2 s.
20. Cancelling an offer download: progress shown, Cancel cleans temp/pack, job removed, no activation, no re-offer, upstream 1.
21. Silent auto mode (both ticks enabled): no Toast (`offersShown=0`), one `autoDownloadsStarted`, real download/activation and re-OCR to `eng+chi_sim+jpn`, upstream 1.
22. Unchecking Ask during an in-flight auto download: host cancels job, no install/activation/temp, auto tick disabled in UI, no Toast, upstream 1.
23. Simplified Chinese copy: real Toast renders `自动判断，仅供参考`, `下载并启用`, `暂不`, `不再询问日语`.

Final local evidence: `test-results/e2e/summary.json`, `test-results/e2e-languages/summary.json`, `test-results/e2e-language-offers/summary.json`, and screenshots under `evidence/browser-stock/`, `evidence/browser-languages/`, and `evidence/browser-language-offers/`.

## 2. Real computer-use acceptance (actual DSH Desktop window)

The acceptance journey used the real **DeepSeek Harness.exe** desktop application (version 0.3.0-rc.4), not the browser harness or DOM injection. CUA checked capabilities (`platform: windows`, accessibility/screen recording available, `systemInput: true`, session unlocked), read the isolated window's accessibility tree/screenshots, and drove controls with window-directed UIA invoke/expand actions.

### Disposable real-app setup

- Test root: `test-results/cua-v0.5.0/` with `DSH_HOME=test-results/cua-v0.5.0/dsh-home`, Electron `--user-data-dir=test-results/cua-v0.5.0/electron-user-data`, and a disposable `workspace/` containing the Japanese/Korean fixture copies. The existing `.credentials.yaml` was copied only into the disposable home to complete local onboarding; its contents were never read or recorded. The disposable workspace store was pointed at the test folder; the real `~/Documents/deepseek-harness/default-workspace` was not modified.
- The isolated Desktop instance was launched with `ELECTRON_RUN_AS_NODE` removed from its environment so Electron started in app mode. After its first launch initialized the profile, the packed v0.5.0 tarball was installed with `dsh plugin --profile desktop add …\dist\dsh-image-text-select-0.5.0.tgz`; installed package metadata reported **dsh-image-text-select@0.5.0**. No DSH core file or active profile was edited.
- Observed evidence is under `test-results/cua-v0.5.0/evidence/`: `01-settings-default-ask.webp`, `02-japanese-offer-toast.webp`, `03-japanese-activated-after-accept.webp`, `04-settings-after-japanese-active.webp`, `state-01-fresh.json`, `state-02-japanese-active.json`, `state-03-final.json`, and `installed-package.json`.

### What was actually observed

1. **Fresh Settings surface:** opened Account menu → Settings → OCR Languages. The real settings section showed **Missing OCR languages**, checkbox **Offer to download missing OCR language packs when detected** visibly **checked**, **Download and activate automatically without asking** visibly **unchecked**, and **Activate language packs after download.** checked; English and Chinese were Active. Persisted fresh state was `installed:{}`, `active:["eng","chi_sim"]`, `activateAfterDownload:true`, `offerMissingLanguagePacks:true`, `autoDownloadDetected:false`, `declinedLanguageOffers:[]`.
2. **Offer in the real app:** created a new session using the disposable `cua-workspace`, opened the Files tool, and opened `japanese_paragraph.png` in the stock right-sidebar image viewer. The stock viewer showed the recognized low-confidence OCR tokens, then the real shared DSH Toast appeared top-center as a body portal: “Looks like Japanese (an automatic guess). Download and activate the 1.9 MB Japanese OCR pack to add Japanese to OCR?” with actionable inline buttons **Download & activate**, **Not now**, and **Don't ask again for Japanese**. Before acceptance, host state had no installed pack or download job.
3. **Accept:** clicked **Download & activate**. The Toast dismissed. The real host downloaded the pinned Japanese model over HTTPS and committed it; state then had `installed.jpn` = 2,030,256 bytes, SHA-256 `2b63ebfbf1484de4a08ce53b29ef98a1c17658a93cbd38acb665d7d316d0be88`, `active:["eng","chi_sim","jpn"]`, with the offer/auto/manual prefs unchanged. Without reopening the image, the stock viewer's accessible recognized tokens changed to proper Japanese (`日本語のテキストを…`) and no second Toast appeared.
4. **Afterward:** reopened Settings → OCR Languages. English, Chinese, and Japanese were all checked and marked **Active**; the Japanese row showed **Japanese / 日本語 / Active / Installed / Remove**; the Ask checkbox was still checked and the auto tick still unchecked. A screenshot of this post-accept state is in evidence. The disposable home/user-data, including the copied credentials, was removed after verification; only screenshots/JSON evidence remains.

The real CUA journey verified the actual DSH Desktop Settings surface, default Ask tick, real shared Toast rendering/actions, real pinned HTTPS download, atomic activation, visible OCR output improvement/re-run, and persisted UI/state afterward. Korean/Russian accept/reload, full host restart offline, failure/cancel, silent auto mode, in-flight cancellation, and Simplified Chinese copy are covered by the real-Edge automated suite above rather than claimed from the Desktop journey.

## 3. Final package and packaging checks

`npm run pack:local` rebuilds `lib/` and assets, runs all 69 unit checks, and packs `dist/dsh-image-text-select-0.5.0.tgz` plus `dist/tarball-manifest.json` and `dist/SHA256SUMS.txt`. The tarball has 27 files: `package.json` at 0.5.0, maintained docs, `cordis.patch.yml`, host modules + `lib/client.js`, build manifests, the bundled Tesseract worker, LSTM + Legacy core variants, bundled `eng`/`chi_sim`, and bundled `osd`; downloadable language models remain unbundled. `scripts/pack.mjs` requires the new assets and rejects development-only paths (`src/`, `test/`, `scripts/`, `vendor/`, `docs/`, `evidence/`, `node_modules/`, `.scratch/`, `test-results/`, `.git/`, source maps, env files, `dist/`). The exact final tarball size/hash, file manifest, and installed metadata are recorded in the local delivery evidence under `dist/` and `test-results/cua-v0.5.0/evidence/`.

## 4. Residual limits

- Real Desktop CUA exercised Japanese offer acceptance and post-accept Settings; Korean/Russian, failure, cancellation, silent auto mode, full host restart, and Simplified Chinese copy were exercised against the built plugin with real Edge/Tesseract/host responders rather than each being screenshotted in the real Desktop window.
- OSD v1 deliberately offers only high-confidence Korean/Cyrillic/Japanese script results. Han-only (Chinese ambiguity) and Latin-script languages produce no offer; low-confidence/null/failed detection produces no offer. The 0.5 threshold and 70 poor-OCR confidence threshold were calibrated against the included fixtures and remain conservative policy values.
- The active `~/.dsh/profiles/desktop` installation was left untouched while the assistant session was running; acceptance used the real Desktop executable with an isolated disposable home/user-data/profile.
- First-time pack download requires access to `cdn.jsdelivr.net`; installed packs, OSD assets, recognition, activation, and reload/restart/offline reuse are local. Existing v0.3/v0.4 normalized-result cache entries remain isolated by their prior keys as documented in earlier releases.
