# Image Text Select · `dsh-image-text-select`

A local, reversible DSH plugin that turns text inside a **right-sidebar image preview** into real, selectable text. Open a supported image, choose **Select text**, and transparent OCR spans are laid over the actual pixels. Drag with the mouse or use native touch selection to highlight words; copy with `Ctrl+C` / `Cmd+C`, or use **Copy all**.

Version `0.1.0` targets **DSH Desktop 0.3.0-rc.4** and its Web UI. It is an external plugin: no DSH core file or `app.asar` is modified.

## Use

1. Open a `png`, `jpg`, `jpeg`, `webp`, or `bmp` file in DSH's right sidebar. With the plugin enabled, the **Image Text Select** viewer is the external image renderer. The built-in image viewer remains available from DSH's viewer menu.
2. The image opens in **Browse** mode. No OCR has run yet. Pinch, wheel, drag, Fit / Fit width / 1:1, rotate, and full screen work like an ordinary image viewer.
3. Click **Select text** (touch: tap). The compressed local runtime and `eng + chi_sim` models load through the plugin's own authenticated host route. Status shows `Preparing OCR… NN%`, then `Recognizing… NN%`.
4. When ready, the button changes to **Done**, and transparent text boxes sit over the visible words. Drag across text to see the blue/teal native selection highlight.
   - Desktop: `Ctrl+C` / `Cmd+C` copies the normalized selection.
   - Phone: long-press/drag for native selection handles, then the native Copy menu. **Copy all** is a one-tap alternative.
   - **Copy all** copies the entire normalized OCR transcript; the button briefly shows **Copied**.
5. **Done** returns to Browse mode and clears the overlay selection, so pan/zoom gestures work normally. Switching images resets mode/result and discards any stale in-flight job.
6. A recognized result is cached locally. Closing and reopening, or reloading the Web page, makes the same image ready almost immediately without launching a worker or re-fetching OCR assets.

### Status and edge states

| Status | Meaning |
|---|---|
| `OCR idle · runs locally` | Browse mode; OCR is lazy and has not run for this image. |
| `Preparing OCR… NN%` | Checking cache / preparing the bounded canvas / loading worker, core, and language data. |
| `Recognizing… NN%` | Tesseract is running in its Web Worker; the UI stays responsive. |
| `Text ready · drag to select` | Transparent tokens are active; Done/Copy all are available. |
| `No text found` | OCR produced no usable tokens. The original image stays visible, Select mode stays off, and Copy all stays disabled. |
| OCR error + **Retry** | Worker/asset/recognition failure. The image remains visible; Retry creates a fresh worker. |
| Decode error | Corrupt/unreadable bytes show a normal viewer error and OCR controls are disabled. |

A click while OCR is running is ignored (the button is disabled), so a second worker cannot start. If the image changes while OCR runs, the old job is cancelled/epoch-tagged and its late output is never applied or cached under the new image.

## Supported scope

- **Formats:** `png`, `jpg`, `jpeg`, `webp`, `bmp`.
- **Not claimed:** `gif`, `ico`, `svg`, PDF, HEIC, chat lightbox images, markdown-inline images. Unsupported formats fall back normally.
- **Primary OCR target:** clear, upright text in screenshots/documents, including English, Simplified Chinese, mixed Chinese/English, dark screenshots, numbered lists, simple tables, and code-like text (best effort).
- **Known accuracy limits:** handwriting, decorative fonts, sub-10px glyphs, motion blur, steep perspective, curved/vertical text, or tilted scans can degrade recognition or box alignment. Tesseract's `chi_sim` model can drop a closing punctuation mark or confuse similar punctuation. In our fixture matrix, compact small-print mixed text had a 3.3% character error rate, a ruled table misread one filename dot as a comma, and deliberately tiny text changed a capital `S` to lowercase `s`. Code punctuation was recognized, but leading indentation is intentionally normalized away. See [VERIFY.md](VERIFY.md) for the exact results.
- **Not promised:** perfect OCR, exact original layout/whitespace, document editing, OCR of arbitrary regions, or native mobile apps.

## Privacy and security

- **OCR is local.** `tesseract.js@7.0.0`, `tesseract.js-core@7.0.0` (relaxed-SIMD, SIMD, and scalar LSTM variants), and `eng` + `chi_sim` `4.0.0_best_int` models are bundled. No cloud OCR/API, API key, analytics, telemetry, or CDN is used. OCR output never leaves the browser except through the user's own clipboard action.
- **Images stay local.** The host half serves only the plugin's static engine files. Original image bytes are read-only: the viewer creates a private object URL from the borrowed `Uint8Array`; OCR draws the displayed `<img>` onto an opaque white canvas (so transparent PNGs work), then passes a PNG Blob to the Tesseract Web Worker in the browser. Image pixels never travel to the host route or session logs.
- **Small, audited host surface.** `src/host/index.js` registers one named prefix route, `/_dsh-image-text-select/assets`, with `auth: 'required'`, GET/HEAD only, and a generated exact allow-list of six files. Unknown names, traversal, encoded traversal, and backslashes return 404. No arbitrary file path is accepted. Responses carry ETag/304 revalidation, `nosniff`, `no-referrer`, and same-origin resource policy. The route is served same-origin through both the browser Web Server and Desktop's `dsh-app://app` forwarding protocol (the desktop session cookie never enters renderer JavaScript).
- **OCR text is untrusted.** Recognized text is placed only with React text nodes / DOM text, never HTML injection. Sensitive images still deserve care: OCR text is cached locally in the browser and may be copied to the OS clipboard when the user asks.
- **Local cache.** Memory map plus IndexedDB database `dsh-image-text-select`, store `ocr-results`, capped at 64 results. Keys include SHA-256 of the original bytes, schema version, engine/version, language set, preprocessing version, max input dimension, and OCR config. Only normalized result JSON is stored, never image bytes. SHA-256 uses Web Crypto when available with a pure-JS fallback for plain LAN HTTP phone contexts; cache write failures/quota/private-mode errors are ignored. Quota cleanup/private-data clearing in the browser also clears this cache.
- **No core/app changes.** The plugin is installed into the active profile's own dependency/bundle layer and can be removed cleanly.

## Technical overview

- **Client entry** (`src/client/index.js` → `lib/client.js`): DSH `window.__ModuleLoader__.load` classic bundle requiring only host-provided `react`. `apply(ctx)` registers locale dictionaries, the external `dsh-image-text-select/viewer` document renderer (`priority: 'extension'`, `loading: 'bytes-complete'`, `wrap: false`) for the five raster suffixes, and its keyed body in `sidebar.right.tab.document`. It deliberately does **not** register a conversation lightbox override.
- **Viewer** (`src/client/viewer.js`, `toolbar.js`): fork/adaptation of the MIT `VFVrPQ/dsh-preview-image@0.1.1` zoom/pan/fit/rotate/full-screen viewer, renamed into this plugin, plus the OCR state machine, status/progress UI, Retry/Copy all, cache, epoch guards, and lifecycle cleanup.
- **Image preprocessing** (`image-preprocess.js`): the browser's displayed `<img>` handles orientation (verified with an EXIF Orientation=6 JPEG); draw to an opaque white canvas at the displayed aspect ratio; only downscale when the longest edge exceeds `MAX_OCR_DIM = 2800`; export PNG; map boxes back with separate `scaleX`/`scaleY`. Source images above 64 megapixels get a clear OCR limit error while the viewer stays usable.
- **OCR controller** (`ocr-controller.js`): lazy single warm worker per viewer, explicit local `workerPath`, `corePath` directory, and `langPath`; `workerBlobURL:false`; `OEM.LSTM_ONLY`; `cacheMethod:'none'`; timeout 180s desktop / 300s touch; terminate+recreate on error/cancel/timeout. First pass uses Tesseract's default segmentation (strong for mixed paragraphs and slightly tilted scans); if and only if it returns no text, a per-call PSM 3 + preserve-interword-spaces override retries for simple ruled tables. The override is restored automatically.
- **NormalizedResult v1** (`normalize-result.js`): `schemaVersion`, engine/version, languages, source hash/mime/dimensions, OCR input size/factors, confidence, lines, tokens, and full text. All bboxes are in **original displayed image pixels**. Chinese word tokens are split into per-symbol CJK spans for finer hits and cleaner copy; low-confidence punctuation-only hallucinations are dropped, but words are never hidden by confidence. Spacing uses raw engine word-boundary evidence first (so `支持 eng` and `Hi世界` are handled sensibly) with geometry as fallback.
- **Selectable overlay** (`overlay.js`): PDF.js-style absolutely positioned transparent DOM `<span>` tokens inside the same scaled/rotated frame as the `<img>`. Each span uses the OCR token text, height-derived font size, `white-space: pre`, measured canvas text width, and `transform: scaleX(targetWidth / measuredWidth)`. Transparent separators provide selectable spaces/newlines. Native selection engine supplies the highlight (`::selection` translucent blue) and OS touch/mouse behavior; no synthetic mouse-selection hack is used.
- **Copy** (`copy.js`): pure normalizers remove only OCR-inserted CJK spaces, keep one Latin space, retain numeric/identifier/URL punctuation and line breaks, trim outer whitespace, and never autocorrect content. A `copy` listener applies this normalization to native selections; partial-token selections are preserved from `Selection.toString()`. Copy all prefers `navigator.clipboard.writeText`, falling back to a temporary readonly textarea + `execCommand('copy')`.
- **Host/assets** (`src/host/index.js`, `scripts/build.mjs` → `lib/index.js`, `lib/asset-manifest.js`): six bundled files with SHA-256/bytes/MIME in `assets/runtime-manifest.json`; source package versions and hashes recorded for provenance.

## Build, test, package

From the source project root:

```powershell
npm install
npm run build          # lib/index.js, lib/client.js, lib/asset-manifest.js, assets/runtime/*, assets/lang/*
npm test               # node:test pure functions + built bundle/host tests
npm run test:e2e       # real Edge + actual OCR bundle + mouse selection/copy/cache/mobile emulation
npm run pack:local     # rebuild, test, npm pack to dist/dsh-image-text-select-0.1.0.tgz
```

- Generated files under `lib/`, `assets/runtime`, `assets/lang/`, `dist/`, `test-results/`, and `evidence/` are outputs and are not committed to the public repository. Source of truth is `src/`, `scripts/`, `test/`.
- `vendor/upstream-preview-image/` is the pinned MIT reference checkout for attribution/reference; it is not shipped in the tarball. Its license and full third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and `licenses/`.
- Dev-only dependencies: `tesseract.js@7.0.0`, `tesseract.js-core@7.0.0`, `@tesseract.js-data/eng@1.0.0`, `@tesseract.js-data/chi_sim@1.0.0`, `esbuild@0.25.12`, `playwright-core@1.66.1`, `react@18.3.1`, `react-dom@18.3.1` (React only for the standalone test harness; DSH supplies the real platform React). The installed tarball contains no `node_modules`, tests, or dev harness.
- `python scripts/make-fixtures.py` regenerates deterministic private-content-free fixtures with Pillow and Windows Segoe UI / Microsoft YaHei / Consolas fonts (requires Python + Pillow at dev time only).

## Install, enable, disable, remove

Published package: **`dsh-image-text-select@0.1.0` on npm**. The self-contained package includes the built host/client bundles plus all OCR runtime/model assets. `npm run pack:local` can also produce an equivalent local `dist/dsh-image-text-select-0.1.0.tgz`.

DSH manages plugins through pnpm in the selected profile. With `dsh` on PATH:

```powershell
# Install the published package into a profile:
dsh plugin --profile desktop add dsh-image-text-select

# Or install a locally built tarball:
dsh plugin --profile desktop add .\dist\dsh-image-text-select-0.1.0.tgz
```

Then restart DSH Desktop (or let the app's plugin manager reload). The profile `package.json` gets `dsh-image-text-select` as a local `file:` dependency and adds it to `dsh.profile.bundles`; the bundle patch inserts the host row that serves the client and assets.

**Disable without removing:** turn off the `dsh-image-text-select` plugin row in DSH's plugin manager (or add `- id: dsh-image-text-select` / `disabled: true` to `$DSH_HOME\profiles\desktop\cordis.patch.yml`) and reload. With the bundle inactive, DSH's built-in image renderer handles the files again. The external registration override exists only while the client plugin is loaded; built-in alternatives remain selectable from the viewer menu even when enabled.

**Uninstall:**

```powershell
dsh plugin --profile desktop remove dsh-image-text-select
```

Restart DSH. Built-in preview returns immediately when the plugin is not active. The browser cache is not removed automatically; clear site data for the DSH origin or delete IndexedDB database `dsh-image-text-select` if a full local cache wipe is desired.

**Rollback:** before installing into a profile, back up its `package.json`, `cordis.patch.yml`, `pnpm-lock.yaml`, and workspace/config files outside `node_modules`. To roll back, stop DSH, restore those files, and restart. Removing the package through the CLI is the preferred reversible path. Project source/dist files are independent and untouched by rollback. The live Plugins-page toggle was also exercised in a real Desktop app: off restored the native preview; on restored this viewer.

Build, automated-test, and real-desktop verification results are recorded in [VERIFY.md](VERIFY.md). Local screenshot evidence is retained outside the public repository because it contains the test machine's desktop UI and local paths.

## License

Project code: MIT. Adapted viewer portions: MIT, Copyright (c) 2026 VFVrPQ. Tesseract.js and its core: Apache-2.0. Traineddata packages: MIT as declared by their package metadata. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
