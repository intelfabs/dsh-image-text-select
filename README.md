# Image Text Select · `dsh-image-text-select` v0.4.2

**The stock DSH image viewer, with automatic selectable OCR and downloadable language packs that activate automatically by default.**

Version `0.4.2` targets **DSH Desktop 0.3.0-rc.4** and declares `engines.dsh: ">=0.2.3"`. It is an external, reversible plugin: no DSH core file or `app.asar` is touched.

All three host HTTP routes already register with `auth: "required"`. DSH 0.2.3 and newer enforce that host-level route admission; older hosts are rejected during compatibility checks because they ignored this field.

The plugin no longer registers a document renderer, sidebar slot, React viewer, toolbar, or menu. DSH's built-in `ImageBody` stays the actual viewer. The plugin observes mounted stock images, runs local OCR silently, and appends one transparent native-selectable text layer after recognition succeeds. In normal use the only visible trace is the browser/OS selection highlight while the user drags over recognized text.

Language management lives in a separate plugin-owned **Settings → OCR Languages** section (and is registered through DSH's supported `settings.section` slot). It never adds download buttons, progress bars, OCR menus, or language controls to the stock image viewer.

## Install

### From dshmarket

Open dshmarket in DSH, search for `dsh-image-text-select` (or `intelfabs/dsh-image-text-select`), and choose **Install**. The listing installs the prebuilt npm package; no compiler or install script is needed.

### From the command line

```sh
dsh plugin --profile desktop add dsh-image-text-select
```

Use `--profile web` instead of `--profile desktop` for a `dsh web` profile, then restart DSH so the host half activates. pnpm may hold a newly published npm version for up to 24 hours. To try a release that is still inside that window, name its version explicitly: `dsh plugin --profile desktop add dsh-image-text-select@0.4.2`.

## What v0.4.2 adds

- **Activate newly downloaded packs automatically, by default.** A verified successful download atomically installs the pinned model and adds its language to the active OCR set alongside existing active languages. Existing choices are preserved, canonical catalog order is kept, and duplicates are avoided.
- **Opt-out Settings checkbox.** **Settings → OCR Languages** adds **Activate language packs after download.**, checked for fresh installations and for legacy saved state that has no such preference. Only an explicit saved `false` disables it. English and Simplified Chinese copy plus a short hint explain that unchecking means download/install only.
- **Host-authoritative, commit-time behavior.** The plugin-owned host persists `activateAfterDownload` and reads the value at download commit, so changing the checkbox while a transfer is in flight controls that completion. Toggling never activates or deactivates already installed languages. Existing installed-but-inactive packs are not activated retroactively by an upgrade, enabling the checkbox, or an idempotent repeated Download request.
- **Existing runtime handles the transition.** The client store publishes the new active set after download, and the existing `OcrController`/enhancer path discards or recreates the worker as appropriate and reruns visible displayed images under the new set. Cache entries stay isolated by language codes and pinned model fingerprints; no app or renderer restart is needed after activation.
- **Failure and safety behavior preserved.** Cancelled, failed, timed-out, checksum-rejected, rejected-content, and partial downloads never activate anything; a successful manual **Retry** counts as a successful download. v0.4.1's `engines.dsh: ">=0.2.3"` declaration and `auth: "required"` on all three host routes remain in place.

## Language-pack capabilities from v0.4.0

- **Downloadable Tesseract language packs:** English and Simplified Chinese remain bundled and work offline out of the box. German, French, Spanish, Italian, Portuguese, Japanese, Korean, Russian, Dutch, and Vietnamese can be downloaded individually from a pinned catalog after an explicit click.
- **Real management UI:** each language shows bundled / installed / not-installed state, expected size, pinned model version/source/license, Download, determinate progress, Cancel, Retry, Remove, and an active-language checkbox. One or more installed languages can be active simultaneously; at least one must stay active.
- **Secure host downloader:** HTTPS only, pinned catalog URL, fixed byte-size cap and exact expected size, SHA-256 verification, temporary directory, atomic rename into a content-addressed cache path. Failed checksum/size/content checks discard the partial file.
- **Durable offline packs:** installed models and settings live under `$DSH_HOME/cache/dsh-image-text-select/language-packs/` (default `~/.dsh/...`), outside the plugin package, `node_modules`, and `app.asar`. They survive plugin and app updates, restarts, and browser reloads. No upstream request occurs until the user clicks Download.
- **Dynamic OCR runtime:** the warm Tesseract worker is discarded and recreated lazily only when active language codes or their pinned model identities change. Stale jobs are cancelled and a currently displayed image is re-recognized under the new set without duplicate automatic jobs.
- **Correct result caching:** the normalized-result key now includes every active language code plus each active model's version and SHA-256. The same image can hold separate cache entries for `eng`, `eng+deu`, and `deu` without cross-language reuse.
- **Preserved stock behavior:** silent automatic OCR, memory + IndexedDB cache, transparent overlay alignment, English/Chinese native selection, zoom/pan/rotation/fullscreen shortcuts, original right-click menu, Copy image pixels, and byte-identical Download remain unchanged.

## Preserved from v0.3.0

- **Appearance is the stock viewer again:** original background, fit-width behavior, 12 px frame padding, rounded image, shadow-free image box, and DSH's own hover-revealed zoom controls. There is no plugin stage, toolbar, metadata strip, progress line, retry chip, overflow menu, or OCR button.
- **Right-click is restored:** right-clicking the image or a transparent OCR token opens DSH's original shared image context menu with **Copy image**, **Download**, **Save as...**, and **Show in folder** (localization and availability remain DSH's).
- **Copy image copies pixels:** the stock file-action provider builds its image target from the original stock `<img>` and reads the original file bytes. The clipboard receives the image, never the OCR transcript.
- **Download / Save as use the original image:** DSH's original file-action path is unchanged. A verified Download was byte-for-byte identical to the source PNG.
- **OCR stays invisible and automatic:** it starts after the image has painted (cache first), with no progress bar, mode switch, or extra controls. Cache hits mount tokens almost immediately.
- **Performance is kept:** warm `OcrController` reuse, memory + IndexedDB normalized-result cache, bounded canvas preprocessing, pixel-hash-keyed cache entries, default bundled `eng + chi_sim`, and the bundled relaxed-SIMD/SIMD/scalar LSTM runtime.
- **Interaction capabilities are preserved:** stock panning, Ctrl+wheel zoom, hover zoom controls and Fit width/100% menu all remain functional. Keyboard `+` / `-`, `0`, `1`, `R`, `F`, arrow panning, and `Esc` remain available without adding UI. `R` and `F` are the only opt-in presentation additions (rotated layout and fullscreen on the stock viewer section); no normal-mode style targets the stock viewer.

## Use

1. Open a supported image file (`png`, `jpg`, `jpeg`, `webp`, `bmp`, and stock's other raster types) in DSH's right sidebar. The stock **Image** viewer is used automatically; there is no second plugin viewer in the Open with list.
2. Local OCR starts on its own after paint. Nothing is shown while it runs. If recognition finds no text, the stock image simply stays unchanged.
3. Once tokens exist, drag directly across visible words in the image. Native browser selection draws the highlight; `Ctrl+C` / `Cmd+C` copies the normalized selection, including CJK/Latin spacing rules and line breaks.
   - A drag that begins on a transparent token belongs to native text selection.
   - A drag that begins on an uncovered part of the stock image belongs to the stock pan handler. At fit-width or when there is no overflow it keeps the stock native drag behavior.
   - Touch long-press/drag uses the browser's native text selection over token boxes.
4. Right-click anywhere on the image or a token and use the normal stock menu:
   - **Copy image** — original image pixels are written to the OS clipboard (`image/png`).
   - **Download** — DSH downloads the original image file.
   - **Save as...** — DSH's original save flow.
5. Stock zoom/pan remain available through the hover-revealed bottom-right controls, its zoom dropdown, Ctrl+wheel, and image dragging when overflow exists.

### Language packs

1. Open **Settings → OCR Languages**. This section is owned by the plugin, works in Settings, and is not part of the stock viewer. (On DSH versions that surface a bundle's `settings.section` on its Plugins-page detail, the same section is reused there.)
2. The **Active OCR languages** list contains every bundled or installed language. Check the languages that should be loaded into OCR. Unchecking is allowed only while at least one language remains active.
3. Under **After download**, leave **Activate language packs after download.** checked (the default) to auto-activate new packs, or uncheck it to download and install only. The hint states: "Newly downloaded languages are added to the active OCR languages automatically. Uncheck to download and install only." This preference only affects future download completions; it never changes the active status of languages already installed.
4. In **Language packs**, choose **Download** next to a language. The host downloads only that pinned model over HTTPS. Progress is shown in the row; **Cancel** aborts the transfer and deletes the partial file. **Retry** is offered after a network, size, content-type, or checksum failure, and a successful Retry behaves like any successful download.
5. After verification completes, the language becomes **Installed** (or **Bundled offline** for English and Chinese). With automatic activation on, it is also added to **Active OCR languages** at the same commit, keeping every previously active language and using canonical catalog order. The worker is swapped as needed and visible OCR reruns with the new set. With the option off, the pack is installed but stays inactive until manually checked later.
6. **Remove** deletes an installed non-bundled pack and its model route. If it was active, the active set falls back to the remaining active bundled languages (or the English + Simplified Chinese defaults when none remain).
7. Once installed, a pack is served from the local DSH host and works with no internet connection. Only model data is downloaded after the explicit Download click; image pixels and recognized text never leave the device. There is no automatic downloading or language detection.

### Supported catalog

| Code | Language | Delivery | Model |
|---|---|---|---|
| `eng` | English | Bundled offline | Tesseract `4.0.0_best_int` |
| `chi_sim` | Chinese (Simplified) | Bundled offline | Tesseract `4.0.0_best_int` |
| `deu` | German | Download | Tesseract `4.0.0_best_int` |
| `fra` | French | Download | Tesseract `4.0.0_best_int` |
| `spa` | Spanish | Download | Tesseract `4.0.0_best_int` |
| `ita` | Italian | Download | Tesseract `4.0.0_best_int` |
| `por` | Portuguese | Download | Tesseract `4.0.0_best_int` |
| `jpn` | Japanese | Download | Tesseract `4.0.0_best_int` |
| `kor` | Korean | Download | Tesseract `4.0.0_best_int` |
| `rus` | Russian | Download | Tesseract `4.0.0_best_int` |
| `nld` | Dutch | Download | Tesseract `4.0.0_best_int` |
| `vie` | Vietnamese | Download | Tesseract `4.0.0_best_int` |

All entries are defined in the built-in pinned catalog with Tesseract.js-data package `1.0.0`, expected compressed bytes, SHA-256, and MIT license. The browser never supplies a URL, path, hash, or file name.

### Keyboard shortcuts (invisible; when focus/selection is in the stock viewer)

| Key | Action |
|---|---|
| `+` / `-` | Trigger the stock Zoom in / Zoom out controls |
| `0` | Choose **Fit width** in the stock zoom dropdown |
| `1` | Choose **100%** in the stock zoom dropdown |
| `R` | Rotate the stock image and aligned text layer by 90° (`0→90→180→270→0`) |
| `F` | Fullscreen the stock viewer section; `Esc` exits |
| Arrows | Scroll the stock pan scrollport |
| `Ctrl`/`Cmd` + `C` | Copy selected OCR text natively (normalized by the plugin) |

The plugin does not intercept typing in inputs or editable elements and ignores events with Ctrl/Cmd/Alt modifiers. `0`/`1` explicitly scope to the stock zoom dropdown and ignore unrelated app menus.

## How it works

### Stock-first architecture

- **Client entry** (`src/client/index.js` → `lib/client.js`): a classic `window.__ModuleLoader__` bundle whose only platform module is host-provided React (used solely to render the plugin-owned settings section). It injects `slots` and `locale`, installs the viewer and management styles, starts the invisible enhancer, and registers exactly one `settings.section` (`id: dsh-image-text-select`) plus its locale dictionary. No viewer slots, document-preview registry, or `react-dom` are used.
- **Stock enhancer** (`src/client/stock-enhancer.js`): one `MutationObserver` watches for stock image bodies matching `[data-image-preview] [data-document-zoom-surface] > img`. For each image it:
  1. Waits until the stock image is decoded and visible; hidden tabs stay idle.
  2. Waits two animation frames, then reads the blob URL's original bytes, hashes them, and checks the memory/IndexedDB cache before doing any OCR work.
  3. On a miss, draws the stock `<img>` to an opaque white bounded canvas (EXIF orientation honored by the browser), sends it to the warm local worker, normalizes/caches the result, and publishes it.
  4. Appends a single `div[data-its-overlay]` **beside** the stock `<img>` inside the stock zoom surface. It never wraps, replaces, re-parents, or restyles the normal-mode image/frame/controls.
  5. Keeps the overlay aligned with the image's real rendered box using `ResizeObserver` + viewport attribute observation. The overlay starts hidden/zero-scale until its first valid transform is in place, so it cannot transiently create scrollbars and freeze a stale scale.
  6. Waits for the first local language-status read before the first automatic job, adopts the persisted active language set as the initial configuration, and on later active-set changes invalidates stale jobs, removes old-language overlays, and reruns visible displayed images once under the new set.
- **Transparent text layer** (`src/client/overlay.js`, `src/client/styles.js`): absolutely positioned spans in original-image pixel coordinates, scaled to the stock image box. A shared canvas measurement gives each token a tight horizontal `scaleX`. `::selection` is the familiar translucent blue; normal token text/background/outline are fully transparent. The layer is `pointer-events:none`; only tight token boxes are `pointer-events:auto` and `user-select:text`.
- **Right-click forwarding** (`forwardContextMenuEvent`): only a context-menu gesture on a token is retargeted as a `contextmenu` event on the original stock `<img>` at the same client coordinates. DSH's own `getTriggerProps`/context-menu service then captures the stock image target and renders/executes its original Copy image / Download / Save as actions. The plugin has no menu and no image-copy implementation. Right-clicks on uncovered image areas already hit the stock `<img>` directly.
- **Stock geometry as source of truth:** normal view overlay transform uses `rect.width/naturalWidth`, `rect.height/naturalHeight` from the stock `<img>`, so stock fit-width, pane resizes, fixed zoom, Ctrl+wheel, and scrolling need no duplicated fit math. Rotation is opt-in only, with a small inline layout-box swap on quarter turns and the equivalent affine transform on the overlay; four `R` presses remove the inline properties and restore stock CSS exactly.
- **Copy normalization** (`src/client/copy.js`): unchanged pure normalizers; a capture-phase `copy` listener applies them only when native selection endpoints/common ancestor are inside an OCR overlay.
- **OCR core:** `src/client/ocr-controller.js` loads only the current active language string (for example `eng+deu`) from the authenticated model route. `setLanguageSet` compares language codes and full model fingerprints; identical sets reuse the warm worker, while a real change discards the worker so the next recognition lazily creates one for the new set. Cache hits do not create a controller or launch recognition. In-flight work is epoch-guarded; hidden/removed images and language changes cancel stale jobs.
- **Language store/UI** (`src/client/language-settings-store.js`, `language-settings-ui.js`, `language-ui-copy.js`, `management-styles.js`): a same-origin store reads host status (including `activateAfterDownload`), polls only while a download is active, and exposes install/activate/remove/preference actions to React. The checkbox is rendered only inside the plugin-owned OCR Languages section. Copy is provided in English and Simplified Chinese. All styles target `.dsh-its-lang-*` plugin nodes only.
- **Host/assets** (`src/host/index.js`, `catalog.js`, `language-pack-manager.js`, `language-routes.js`, `scripts/build.mjs`): the existing authenticated immutable asset route `/_dsh-image-text-select/assets/` still serves the exact six compiled runtime files (GET/HEAD, ETag/304, `nosniff`, no-referrer, same-origin). Additional authenticated registrations provide the language management API and catalog-validated model route; a plugin effect releases active downloads on unload.

### Language-pack storage and host routes

- **Management API** (`/_dsh-image-text-select/languages/`): GET `status`; POST `download`, `cancel`, `remove` with `{code}`; POST `active` with `{languages:[...]}`; POST `preferences` with `{activateAfterDownload: boolean}`. Non-boolean preference values are rejected with `INVALID_SETTING`. It accepts JSON only, checks same-origin for changes, bounds body size to 16 KiB, and derives every error and state transition from catalog codes. No request field accepts a URL or filesystem path.
- **Model route** (`/_dsh-image-text-select/language-models/`): authenticated GET/HEAD for exactly `<catalog-code>.traineddata.gz`. Bundled bytes come from the build asset allow-list; downloaded bytes come only from a currently installed, catalog-version-matching, SHA-256-verified cache file. Relative paths, encoded traversal, backslashes, unknown codes, unknown suffixes, and non-GET/HEAD methods are rejected.
- **Disk layout:** `$DSH_HOME/cache/dsh-image-text-select/language-packs/state.json` plus `packs/<code>/<sha256>/<code>.traineddata.gz`. Downloads write under `tmp/`, are fsynced, size-checked, hashed, and atomically renamed. State writes use a temporary file + rename. `state.json` stores `installed`, `active`, and `activateAfterDownload`; missing legacy preference values migrate to `true`, only an explicit saved `false` opts out, and one atomic commit persists installation plus any automatic activation. Startup/cancellation cleans stale temporary directories; corrupt JSON is quarantined and reset to safe defaults.
- **Recovery:** status/read operations verify installed files against the pinned size, SHA-256, model version, and metadata. Missing, truncated, tampered, or stale-version files are removed from installed state and active fallback is applied. A failed download stays visible as an error with Retry but is never treated as installed.
- **Privacy boundary:** outbound network I/O is a single HTTPS GET to the catalog entry's pinned jsDelivr URL, triggered only by `download`. It carries no image or OCR text. The host cache and IndexedDB store only language model data and normalized local OCR results respectively.

### Invisible diagnostics

For verification only, the enhancer exposes counters at `window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__` (`imagesSeen`, `jobsStarted`, `cacheHits`, `cacheMisses`, `cacheWrites`, `controllersCreated`, `recognitionsStarted`, `recognitionsSucceeded`, `overlaysMounted`, `errors`, `languageChanges`, `activeLanguages`, `activeLanguageFingerprint`) and `data-dsh-its-ocr-status` on the stock surface (`idle`, `preparing`, `recognizing`, `ready`, `empty`, `error`). These are attributes/globals, not rendered UI.

Errors are visually silent. One delayed automatic retry is attempted; healthy images keep the full stock viewer. A decode failure remains the stock viewer's error. Very large images (>64 MP) keep the stock viewer intact and only skip OCR. No text-found stays visually silent.

## Right-click verification details

In real DSH Desktop v0.3.0:

- Right-click on a transparent OCR token opened: **Copy image**, **Download**, **Save as...**, **Show in folder**.
- Clicking **Copy image** produced the DSH "Copied" toast. Reading the Windows clipboard yielded a 1180×520 RGB PNG whose pixels were identical to `test/fixtures/demo_screenshot.png` (diff bbox `None`, mean RGB error `[0,0,0]`).
- Clicking **Download** produced "Download complete" and `Downloads/demo_screenshot.png` with SHA-256 `e40742d2faa26306e4790cf318cd021ff0ceac03ecac72e2d794b0e660a34c02`, identical to the original fixture bytes (42,188 bytes).
- Right-click on an uncovered stock-image area still hits the stock `<img>` directly and opens the same menu.

## Supported scope and limits

- **Scope:** DSH Desktop/Web right-sidebar stock image previews. Conversation-image lightboxes, inline Markdown images, PDFs, HEIC, SVG text extraction etc. are not claimed; stock behavior for them is untouched.
- **OCR accuracy:** best on clear upright screenshots/documents in the active language mix. Downloaded languages use the same Tesseract LSTM engine and `4.0.0_best_int` models; accuracy varies by script, font, and language. Only active languages are loaded, so uncheck languages not present in the image. Handwriting, decorative fonts, sub-10px glyphs, extreme perspective, blur, curved/vertical text can degrade results. Existing fixtures include tables, code labels, small text, transparent PNG, EXIF-rotated JPEG, dark-mode images, German text, and an empty/no-text image. See [VERIFY.md](VERIFY.md).
- **Not promised:** perfect OCR, exact original layout/whitespace, editing OCR text, or OCR of arbitrary user-drawn regions.
- **Language-pack limits:** the supported set is the built-in catalog above; arbitrary URLs, local model paths, and custom model uploads are intentionally unsupported. The first download needs access to `cdn.jsdelivr.net`; after installation, recognition and activation are local. `CHANGELOG.md` and docs are included in the npm package.
- **Cache migration:** normalized OCR results from v0.3.0 do not include pinned model identity in their key and are therefore not reused by v0.4.0. The first recognition after upgrade re-runs and stores new entries; old entries are ignored and age out under the 64-entry limit. Delete IndexedDB database `dsh-image-text-select` to remove them immediately.
- **Privacy:** OCR is offline/local; bundled engine/models need no network, and downloads are opt-in and model-only. There is no telemetry, analytics, cloud OCR, CDN fallback during OCR, or upload of images/OCR text. The host downloads only the selected catalog model from pinned jsDelivr. Normalized OCR JSON is cached in IndexedDB database `dsh-image-text-select`, store `ocr-results`, limit 64. Image bytes are never cached by the plugin or sent to its routes. OCR text is cached locally so treat sensitive screenshots accordingly.
- **Text is untrusted:** tokens are created with DOM `textContent`, never HTML injection. Copying only happens on a user selection/keypress.

## Build, test, package

```powershell
npm install
npm run build       # lib/client.js (~170 KiB), lib/index.js + host modules, manifests, bundled OCR assets
npm test            # 52 unit/bundle/host/catalog/downloader/OCR-controller/preference checks
npm run test:e2e    # 35 real-Edge checks: 21 stock-viewer + 14 downloadable-language scenarios
npm run pack:local  # build + unit tests + dist/dsh-image-text-select-0.4.2.tgz
```

- Source of truth: `src/`, `scripts/`, `test/`. `lib/`, `dist/`, `assets/runtime/`, `assets/lang/`, `evidence/`, `test-results/` are generated/local outputs.
- `vendor/upstream-preview-image/` is a historical reference checkout only; no v0.3.0 code imports or redistributes its viewer. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Release history is recorded in [CHANGELOG.md](CHANGELOG.md).
- The stock E2E uses `test/browser/harness.html`, a replica of the stock `ImageBody` DOM and its zoom/pan/menu facts measured from DSH 0.3.0-rc.4. The language E2E uses the same real Chromium/Tesseract worker, the real host downloader/routes with a deterministic upstream emulator serving the actual pinned German model bytes, a management surface rendered from the captured `settings.section` outside the viewer, and real IndexedDB/Clipboard/download checks. Verification results are recorded in [VERIFY.md](VERIFY.md); raw evidence is retained locally and is not committed or published.

## Local tarball install / upgrade from 0.4.1

The profile's dependency is upgraded from the local tarball:

```powershell
dsh plugin --profile desktop remove dsh-image-text-select
dsh plugin --profile desktop add .\dist\dsh-image-text-select-0.4.2.tgz
```

Restart DSH Desktop so the new host half activates. A renderer-only reload cannot replace an already-loaded host module. No core or `app.asar` modification is involved.

- **Disable:** toggle `dsh-image-text-select` off in Plugins (or disable its row) and reload. The enhancer/overlay and language settings section disappear; stock remains unchanged. Installed packs stay in the cache for re-enabling.
- **Uninstall:** `dsh plugin --profile desktop remove dsh-image-text-select`, then reload.
- **Rollback:** before upgrading, back up the profile's `package.json`, `cordis.patch.yml`, and `pnpm-lock.yaml` outside the repository. To roll back, restore those files and reload, or install `dsh-image-text-select@0.4.1` with the same plugin command. v0.4.2 has no runtime dependency on 0.4.1. Existing installed and active language state remains compatible; v0.4.1 ignores the extra preference field.
- **Restart:** host/plugin code changes take effect after the DSH host (Desktop app) restarts. A renderer-only reload updates the browser half but cannot replace an already-loaded host module.
- **Existing packs:** removing the plugin package or installing an app update does not remove `$DSH_HOME/cache/dsh-image-text-select/language-packs`. Existing installed-but-inactive packs stay inactive after upgrading to v0.4.2 or enabling automatic activation. A catalog version/hash update marks old pack files not-installed and requires a fresh explicit download.

## License

Project code: MIT. Tesseract.js and its core: Apache-2.0. Traineddata packages: MIT as declared by their package metadata. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [LICENSE](LICENSE).
