# Verification · v0.4.0 downloadable OCR language packs

Verified on **2026-12-18** against the **DSH Desktop 0.3.0-rc.4 / DSH Web 0.3.0-rc.4** plugin runtime. No DSH core file or `app.asar` was modified. Raw screenshots, logs, downloaded test models, and measurement JSON are kept only as local/ignored verification artifacts; they are not committed and are not part of the npm package.

## 1. Automated results

### Unit / bundle / host — 44 passed

`npm test` runs 44 checks. New language coverage is in `test/unit/languages.test.mjs`; the existing bundle/host checks were updated for the plugin-owned settings section and additional authenticated routes.

- **Catalog:** all 12 entries validate; `eng`/`chi_sim` are the only bundled entries; every entry has a code, display name, Tesseract `4.0.0_best_int` model version, pinned `@tesseract.js-data/<code>@1.0.0` source, expected byte count, 64-hex SHA-256, and MIT license. Duplicate codes, wrong package/version, HTTP or foreign URLs, path-like codes, missing/invalid hashes, zero/oversized byte counts, wrong license, invalid bundled flags, and blank names are rejected. Bundled catalog hashes equal the generated six-file asset allow-list; downloadable models are absent from the package.
- **Safe paths:** cache resolution uses `$DSH_HOME/cache/dsh-image-text-select/language-packs` (default under `~/.dsh`) and rejects locations containing `node_modules` or `app.asar`. Content paths are derived only from validated catalog code + pinned hash.
- **Downloader:** no upstream fetch on status/open; explicit download uses the pinned HTTPS URL, GET, `redirect:"error"`, and an abort signal. A verified download is fsynced/temp-written, atomically renamed, state-persisted without filesystem paths, reloaded by a fresh manager with zero network calls, and served byte-exact. Retry after error works.
- **Failure handling:** checksum mismatch, truncated chunked body, wrong content length, content length above the cap, unexpected content type, HTTP 503, and network failure each produce the expected error, leave no installed pack or temp file, and are retryable. Cancellation aborts the upstream signal, cleans temp files, and does not install.
- **State/lifecycle:** active set validation rejects empty/duplicate/unknown/not-installed sets; canonical catalog order is persisted across restart. Remove deletes files and falls back safely; bundled languages cannot be downloaded again or removed. Deleting an installed file reconciles it out of installed state and active fallback. Invalid state JSON is quarantined and recovered to defaults. A changed catalog hash marks the old install stale, falls back, then atomically installs and cleans the old version on explicit download.
- **Routes:** model responder serves bundled and verified installed catalog bytes only; checks GET/HEAD, 405, ETag/304, content type/length, and rejects unknown code, suffix, folder path, encoded traversal, backslash, and unknown route prefix.
- **Cache/OCR runtime:** same image is isolated across language sets and across model version/hash changes; normalized results carry the model fingerprint. `OcrController` reuses one warm worker for an unchanged fingerprint, reconfigures active-only languages (`eng+deu`, never all installed) on real changes, cancels stale in-flight worker creation, and drops failed/cancelled workers. A settings-store fake API verifies status normalization, unknown-code filtering, subscription notifications, active transition, and the pinned deu fingerprint.
- **Client/UI contract:** bundle requires only host-provided React, injects `slots`/`locale`, registers exactly one `settings.section` (`id/module: dsh-image-text-select`), no viewer replacement/document preview, and English/Chinese dictionaries have matching keys. Existing overlay/transparent stylesheet and stock-only normal-mode assertions remain green.

### Real-Edge browser E2E — 30 passed checks

`npm run test:e2e` runs the original stock suite (21 checks) followed by the language suite (9 checks).

#### Original stock-viewer suite: 21 passed, no regression

- Silent preparing/recognizing and ready overlay are pixel-identical to stock (max RGB diff 0); one direct stock `<img>` + one transparent overlay; only 3 stock zoom controls and no added menu/buttons.
- Cold OCR one job / one worker / one cache write; native English `"Offline OCR turns"` and Chinese `"图片文字选择"` drag + Ctrl+C; worker reuse and normalized-result cache reopen.
- Right-click on token opens stock menu (`Copy image`, `Download`, `Save as...`, `Show in folder`) with stock `<img>` target; Copy image clipboard pixels equal original RGBA SHA-256; Download bytes equal original; right-click outside token remains direct.
- Keyboard zoom + / 0 / 1 with competing menu, R 90/180/270/0 alignment and stock style restoration, fullscreen F/Escape, Ctrl+wheel zoom + drag pan, arrow pan, hover controls, live pane resize, no-text silence, and reload persistent IndexedDB cache all pass.

#### Downloadable-language suite: 9 passed

The suite serves real built client/host code, renders the captured `settings.section` outside the stock viewer, uses the pinned German model bytes from a test-only fixture behind a deterministic CDN-emulating upstream, and uses real Edge/Tesseract/IndexedDB/Clipboard/downloads.

1. Management is in a plugin settings section outside the viewer; stock viewer still exposes only `Zoom out`, `Choose zoom`, `Zoom in`; `eng`/`chi_sim` bundled, `deu`/`jpn` not installed; opening status/settings triggers **0** upstream requests.
2. Upstream failure: explicit Download shows state/error + Retry; no installed state/file.
3. Slow Retry shows determinate progress (`aria-valuenow` > 0, rendered fill width, "Downloading N%"); Cancel aborts, removes partial temp/pack, row returns to Not installed.
4. Corrupt same-size bytes fail SHA-256 verification, leave no install, and offer Retry. Normal Retry atomically installs the real `deu.traineddata.gz`: **1,333,102 bytes**, SHA-256 `306c4280d0cbed46fbff727486bd43b92730181bae80f56941a091f363bdf28b`. State keeps default active set until the user checks German. Real model route serves 200 byte-exact and rejects encoded traversal 404.
5. With upstream set offline, uncheck `chi_sim` → `eng` result cached; check `deu` → `eng+deu` recognizes German + English together (including `Gerät`); uncheck `eng` → `deu` recognizes all German fixture lines. Upstream count remains unchanged (4 total from earlier explicit clicks); combined and deu-only cache keys/fingerprints differ.
6. Native mouse drag + Ctrl+C over the German overlay copies `"Deutsch"` (equals normalized native selection).
7. Re-selecting `eng+deu`, then `deu`, hits each set's own cache entry: `recognitionsStarted` does not increase; cache hits increase. The same image has **4 distinct keys** for `eng+chi_sim`, `eng`, `eng+deu`, `deu`, each carrying its own language fingerprint.
8. Fresh browser context + empty IndexedDB + upstream offline: host-persisted active `deu` is adopted before automatic OCR, worker/model come from local routes, cold recognition succeeds once (`recognitionsStarted=1`, `cacheHits=0`, `errors=0`), no upstream request, and the new IndexedDB entry has the same language/model key/fingerprint as the earlier deu result.
9. Remove deletes the pack directory, makes the deu model route 404, removes deu from active and restores `eng+chi_sim`, UI shows Download again, and stock viewer still has exactly 3 controls with 0 plugin management nodes inside it.

Local evidence from the final run: `test-results/e2e/summary.json`, `test-results/e2e-languages/summary.json`, and screenshots under `evidence/browser-stock/` and `evidence/browser-languages/`.

## 2. Real DSH verification

### 2.1 Installed package

The local `dist/dsh-image-text-select-0.4.0.tgz` was added to the active `desktop` profile with the DSH plugin CLI. The installed package metadata reports `0.4.0`; its `lib/client.js`, `lib/index.js`, catalog, manager, and routes were compared with the built artifacts. The active Desktop process was already running the published v0.3.0 host module and was **not restarted** during this work, because doing so would interrupt the active session. A renderer-only reload cannot replace that loaded host module; restarting DSH Desktop activates the installed final build.

### 2.2 Isolated real DSH host: language management, persistence, removal

To verify the installed tarball in a real DSH host without restarting the active Desktop process, a disposable verification profile was composed from the shipped Web profile plus the packed v0.4.0 tarball and launched with the real DSH CLI (`--no-open`, isolated port), then removed after verification. This uses the real DSH client module loader, slot renderer, settings shell, authenticated WebServer, host plugin manager, and plugin package—not the test harness.

- **Settings surface:** Account menu → Settings lists **OCR Languages**. Opening it renders one `[data-dsh-its-language-manager]` with English/Chinese bundled rows, catalog metadata, Download buttons for all downloadable languages, and no management node inside the stock image viewer.
- **Real CDN download:** clicking Download for German caused the real host to fetch the pinned jsDelivr URL. The UI changed to Installed; `GET /_dsh-image-text-select/languages/status` reported `deu` installed. Local cache state/file were written under `$DSH_HOME/cache/dsh-image-text-select/language-packs/packs/deu/<sha256>/deu.traineddata.gz`: **1,333,102 bytes**, SHA-256 `306c4280d0cbed46fbff727486bd43b92730181bae80f56941a091f363bdf28b`, equal to catalog state. No download occurred on Settings open/status before the click.
- **Activation:** checking German and unchecking Chinese/English updated the real host status from `eng+chi_sim` to `eng+chi_sim+deu` to `eng+deu` to `deu`; the persisted active language string/model descriptors matched. UI screenshots and JSON are in `evidence/dsh-live-v0.4.0/`.
- **Host restart:** the isolated DSH host was stopped and relaunched. A fresh browser context opened Settings and found German still **Installed**, its active checkbox still checked, and host status still `active: ["deu"]` with the same model hash. This confirms pack/settings persistence outside the plugin package and across host restart.
- **Removal:** after restart, clicking Remove deleted the deu pack directory, updated state to no installed deu and `active: ["eng","chi_sim"]`, restored the UI Download state, and removed the active checkbox for German.

Evidence: `evidence/dsh-live-v0.4.0/10-live-real-settings-before.png`, `11-live-real-settings-installed.png`, `12-live-real-settings-german-active.png`, `13-live-real-after-host-restart-persisted.png`, `14-live-real-after-remove-fallback.png`, `live-real-settings-install.json`, `live-real-settings-restart-remove.json`.

### 2.3 Isolated real DSH host: stock viewer behavior

Opening `test/fixtures/german_paragraph.png` from the real Workspace-files tree in the isolated host produced the stock `[data-image-preview]` viewer with one transparent overlay aligned exactly to the stock image rect (maximum rect-axis difference `0.000 px`), three stock zoom controls, zero plugin management nodes in the viewer, and automatic local OCR. A successful real-host run also verified real mouse drag + Ctrl+C for English (`"Offline OCR turns"`) and Chinese (`"图片文字选择"`, no inserted spaces) from the transparent overlay, with the stock viewer and sidebar unchanged.

The live language-management check above used the real host downloader and UI, not the test harness. Full newly-downloaded-German recognition/copy plus right-click Copy image/Download were exercised end-to-end in the real-Edge harness against the built plugin and real Tesseract/German model bytes. Repeated live-host headless sessions were intermittently unable to complete large model fetches through the DSH WebServer → Edge network path (the unchanged v0.3 asset model route showed the same reset), so live right-click Copy image/Download after switching to German is not claimed from this isolated Web-host run. The final browser E2E verifies copy image pixel identity, byte-identical download, and stock menu forwarding with the final built artifacts; v0.3's real Desktop checks of those stock paths are recorded in the git history.

### 2.4 Final package

`npm run pack:local` builds, runs all 44 unit checks, packs `dist/dsh-image-text-select-0.4.0.tgz`, and writes `dist/tarball-manifest.json` / `dist/SHA256SUMS.txt`. The tarball includes `CHANGELOG.md`, the new host modules, `lib/client.js`, bundled runtime, and both bundled language models only. It excludes source, tests, scripts, harness model fixture, evidence, local caches, and development files. Final built client size/hash and tarball hash are reported in the delivery summary and stored in the local manifest.

## 3. Limitations recorded honestly

- The running Desktop process was not restarted; package installation and real-host verification were done without interrupting it. Restart DSH Desktop to activate the installed host half there.
- Only German was exercised end-to-end with real Tesseract OCR and the real CDN. The other nine downloadable catalog entries have pinned package sources, byte counts, and SHA-256 values validated from their `@tesseract.js-data/<code>@1.0.0` packages; they share the same downloader/route/runtime path but were not each OCR-tested.
- Old v0.3 normalized-result cache entries are ignored by the new model-aware key; they are not deleted automatically and age out under the existing 64-entry cap.
- First-time installation requires reaching the pinned CDN. Recognition after installation, including after host restart, is local.
