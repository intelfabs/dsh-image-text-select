# Image Text Select · `dsh-image-text-select` v0.3.0

**The stock DSH image viewer, with automatic selectable OCR as an invisible extra capability.**

Version `0.3.0` targets **DSH Desktop 0.3.0-rc.4**. It is an external, reversible plugin: no DSH core file or `app.asar` is touched.

The plugin no longer registers a document renderer, sidebar slot, React viewer, toolbar, or menu. DSH's built-in `ImageBody` stays the actual viewer. The plugin observes mounted stock images, runs local OCR silently, and appends one transparent native-selectable text layer after recognition succeeds. In normal use the only visible trace is the browser/OS selection highlight while the user drags over recognized text.

## What v0.3.0 fixes

- **Appearance is the stock viewer again:** original background, fit-width behavior, 12 px frame padding, rounded image, shadow-free image box, and DSH's own hover-revealed zoom controls. There is no plugin stage, toolbar, metadata strip, progress line, retry chip, overflow menu, or OCR button.
- **Right-click is restored:** right-clicking the image or a transparent OCR token opens DSH's original shared image context menu with **Copy image**, **Download**, **Save as...**, and **Show in folder** (localization and availability remain DSH's).
- **Copy image copies pixels:** the stock file-action provider builds its image target from the original stock `<img>` and reads the original file bytes. The clipboard receives the image, never the OCR transcript.
- **Download / Save as use the original image:** DSH's original file-action path is unchanged. A verified Download was byte-for-byte identical to the source PNG.
- **OCR stays invisible and automatic:** it starts after the image has painted (cache first), with no progress bar, mode switch, or extra controls. Cache hits mount tokens almost immediately.
- **Performance is kept:** warm `OcrController` reuse, memory + IndexedDB normalized-result cache, bounded canvas preprocessing, pixel-hash-keyed cache entries, `eng + chi_sim`, and the bundled relaxed-SIMD/SIMD/scalar LSTM runtime are unchanged from v0.2.0.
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

- **Client entry** (`src/client/index.js` → `lib/client.js`): a dependency-free classic `window.__ModuleLoader__` bundle. `inject = []`; no locale, slot, document-preview registry, React, or `react-dom` use. `apply(ctx)` installs only a small stylesheet and one effect that starts the enhancer.
- **Stock enhancer** (`src/client/stock-enhancer.js`): one `MutationObserver` watches for stock image bodies matching `[data-image-preview] [data-document-zoom-surface] > img`. For each image it:
  1. Waits until the stock image is decoded and visible; hidden tabs stay idle.
  2. Waits two animation frames, then reads the blob URL's original bytes, hashes them, and checks the memory/IndexedDB cache before doing any OCR work.
  3. On a miss, draws the stock `<img>` to an opaque white bounded canvas (EXIF orientation honored by the browser), sends it to the warm local worker, normalizes/caches the result, and publishes it.
  4. Appends a single `div[data-its-overlay]` **beside** the stock `<img>` inside the stock zoom surface. It never wraps, replaces, re-parents, or restyles the normal-mode image/frame/controls.
  5. Keeps the overlay aligned with the image's real rendered box using `ResizeObserver` + viewport attribute observation. The overlay starts hidden/zero-scale until its first valid transform is in place, so it cannot transiently create scrollbars and freeze a stale scale.
- **Transparent text layer** (`src/client/overlay.js`, `src/client/styles.js`): absolutely positioned spans in original-image pixel coordinates, scaled to the stock image box. A shared canvas measurement gives each token a tight horizontal `scaleX`. `::selection` is the familiar translucent blue; normal token text/background/outline are fully transparent. The layer is `pointer-events:none`; only tight token boxes are `pointer-events:auto` and `user-select:text`.
- **Right-click forwarding** (`forwardContextMenuEvent`): only a context-menu gesture on a token is retargeted as a `contextmenu` event on the original stock `<img>` at the same client coordinates. DSH's own `getTriggerProps`/context-menu service then captures the stock image target and renders/executes its original Copy image / Download / Save as actions. The plugin has no menu and no image-copy implementation. Right-clicks on uncovered image areas already hit the stock `<img>` directly.
- **Stock geometry as source of truth:** normal view overlay transform uses `rect.width/naturalWidth`, `rect.height/naturalHeight` from the stock `<img>`, so stock fit-width, pane resizes, fixed zoom, Ctrl+wheel, and scrolling need no duplicated fit math. Rotation is opt-in only, with a small inline layout-box swap on quarter turns and the equivalent affine transform on the overlay; four `R` presses remove the inline properties and restore stock CSS exactly.
- **Copy normalization** (`src/client/copy.js`): unchanged pure normalizers; a capture-phase `copy` listener applies them only when native selection endpoints/common ancestor are inside an OCR overlay.
- **OCR core** (unchanged from v0.2.0): `src/client/ocr-controller.js`, `image-preprocess.js`, `normalize-result.js`, `hash.js`, `cache.js`, `geometry.js` OCR mapping. One controller per enhancer lifetime is reused for successive images; cache hits do not create a controller or launch recognition. In-flight work is epoch-guarded; a hidden/removed image cancels only its own job.
- **Host/assets** (`src/host/index.js`, `scripts/build.mjs`): same authenticated local asset route `/_dsh-image-text-select/assets/`, GET/HEAD only, exact allow-list of six compiled files, ETag/304, `nosniff`, no-referrer, same-origin resource policy. No image bytes go through the host route; OCR is entirely in the renderer's local Web Worker.

### Invisible diagnostics

For verification only, the enhancer exposes counters at `window.__DSH_IMAGE_TEXT_SELECT_DIAGNOSTICS__` (`imagesSeen`, `jobsStarted`, `cacheHits`, `cacheMisses`, `cacheWrites`, `controllersCreated`, `recognitionsStarted`, `recognitionsSucceeded`, `overlaysMounted`, `errors`) and `data-dsh-its-ocr-status` on the stock surface (`idle`, `preparing`, `recognizing`, `ready`, `empty`, `error`). These are attributes/globals, not rendered UI.

Errors are visually silent. One delayed automatic retry is attempted; healthy images keep the full stock viewer. A decode failure remains the stock viewer's error. Very large images (>64 MP) keep the stock viewer intact and only skip OCR. No text-found stays visually silent.

## Right-click verification details

In real DSH Desktop v0.3.0:

- Right-click on a transparent OCR token opened: **Copy image**, **Download**, **Save as...**, **Show in folder**.
- Clicking **Copy image** produced the DSH "Copied" toast. Reading the Windows clipboard yielded a 1180×520 RGB PNG whose pixels were identical to `test/fixtures/demo_screenshot.png` (diff bbox `None`, mean RGB error `[0,0,0]`).
- Clicking **Download** produced "Download complete" and `Downloads/demo_screenshot.png` with SHA-256 `e40742d2faa26306e4790cf318cd021ff0ceac03ecac72e2d794b0e660a34c02`, identical to the original fixture bytes (42,188 bytes).
- Right-click on an uncovered stock-image area still hits the stock `<img>` directly and opens the same menu.

## Supported scope and limits

- **Scope:** DSH Desktop/Web right-sidebar stock image previews. Conversation-image lightboxes, inline Markdown images, PDFs, HEIC, SVG text extraction etc. are not claimed; stock behavior for them is untouched.
- **OCR accuracy:** best on clear upright screenshots/documents in English/Simplified Chinese/mixed text. Handwriting, decorative fonts, sub-10px glyphs, extreme perspective, blur, curved/vertical text can degrade results. Existing fixtures include tables, code labels, small text, transparent PNG, EXIF-rotated JPEG, dark-mode images and an empty/no-text image. See [VERIFY.md](VERIFY.md).
- **Not promised:** perfect OCR, exact original layout/whitespace, editing OCR text, or OCR of arbitrary user-drawn regions.
- **Privacy:** OCR is offline/local; bundled engine/models only; no CDN, telemetry, analytics, or cloud OCR. Normalized OCR JSON is cached in IndexedDB database `dsh-image-text-select`, store `ocr-results`, limit 64. Image bytes are never cached by the plugin or sent to its asset route. OCR text is cached locally so treat sensitive screenshots accordingly.
- **Text is untrusted:** tokens are created with DOM `textContent`, never HTML injection. Copying only happens on a user selection/keypress.

## Build, test, package

```powershell
npm install
npm run build       # lib/client.js (~122 KB / 124,570 bytes), lib/index.js, manifests, bundled OCR assets
npm test            # 31 unit/bundle/host checks
npm run test:e2e    # 21 real-Edge checks against a faithful stock DOM/gesture replica + real OCR
npm run pack:local  # build + unit tests + dist/dsh-image-text-select-0.3.0.tgz
```

- Source of truth: `src/`, `scripts/`, `test/`. `lib/`, `dist/`, `assets/runtime/`, `assets/lang/`, `evidence/`, `test-results/` are generated/local outputs.
- `vendor/upstream-preview-image/` is a historical reference checkout only; no v0.3.0 code imports or redistributes its viewer. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Release history is recorded in [CHANGELOG.md](CHANGELOG.md).
- The browser E2E uses `test/browser/harness.html`, a replica of the stock `ImageBody` DOM and its zoom/pan/menu facts measured from DSH 0.3.0-rc.4. It exercises real mouse/keyboard/clipboard/downloads and the actual bundled OCR worker/models. Real Desktop results are recorded in [VERIFY.md](VERIFY.md) with screenshots under `evidence/dsh-desktop-v0.3.0/` (local, not published).

## Install / upgrade from 0.2.0

The profile's dependency is upgraded from the local tarball:

```powershell
dsh plugin --profile desktop remove dsh-image-text-select
dsh plugin --profile desktop add .\dist\dsh-image-text-select-0.3.0.tgz
```

Reload the renderer (Ctrl+R) or restart DSH Desktop. No core or `app.asar` modification is involved.

- **Disable:** toggle `dsh-image-text-select` off in Plugins (or disable its row) and reload. Since the plugin registers no viewer, disabling simply removes the enhancer/overlay; stock remains unchanged.
- **Uninstall:** `dsh plugin --profile desktop remove dsh-image-text-select`, then reload.
- **Rollback:** before upgrading, back up the profile's `package.json`, `cordis.patch.yml`, and `pnpm-lock.yaml` outside the repository. To roll back, restore those files and reload, or install `dsh-image-text-select@0.2.0` with the same plugin command. v0.3.0 has no runtime dependency on 0.2.0.
- **Cache:** normalized OCR results from v0.2.0 use the same schema/cache key and remain valid. Clear site data for DSH or delete IndexedDB `dsh-image-text-select` if a cache wipe is desired.

## License

Project code: MIT. Tesseract.js and its core: Apache-2.0. Traineddata packages: MIT as declared by their package metadata. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [LICENSE](LICENSE).
