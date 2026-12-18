# Verification · v0.3.0 stock viewer + invisible OCR

Verified on **2026-12-18** against the installed **DSH Desktop 0.3.0-rc.4** with the desktop profile. No DSH core file or `app.asar` was modified; stock source was extracted read-only for behavioral comparison.

This file records what was actually checked, including two defects found only in real Desktop and the fixes that were re-verified. Raw screenshots/DOM JSON/logs are retained only as untracked local verification artifacts; they are not part of the repository or npm package.

## 1. Direct stock baseline vs v0.3.0

Stock `ImageBody` was observed in real DSH by switching the old 0.2.0 viewer chooser to **Image**. Baseline screenshot: `evidence/stock-regression/01-stock-builtin-viewer.webp`; stock right-click menu baseline: `02-stock-context-menu.webp` (Copy image / Download / Save as... / Show in folder).

Measured stock DOM facts (CSS px in the live 1.75 DPR window):

| Property | Stock baseline | v0.3.0 final | Result |
|---|---|---|---|
| Stock `[data-image-preview]` count | 1 | 1 | same viewer |
| Old `[data-its-viewer]` count | 1 (old plugin) | **0** | no replacement viewer |
| Image rendered rect | `[716.0001, 347.0714, 551.4286, 243.0000]` | identical | fit-width geometry unchanged |
| Stock frame rect | `[704.0000, 116.0000, 575.4286, 705.1429]` | identical | spacing/pane unchanged |
| Image border radius / frame padding | `12px` / `12px` | `12px` / `12px` | same |
| Frame background / background image | transparent / none | transparent / none | no stage/checkerboard/custom surface |
| Stock zoom controls | `Zoom out`, `Choose zoom`, `Zoom in` only; hover-revealed | same 3; 0 extra top buttons | no OCR buttons/menus |

Final live geometry probe is in `evidence/dsh-desktop/v030-live-geometry.json` and `v030-fixed-overlay.json`. Normal-mode CSS in `src/client/styles.js` contains **no selector for `[data-image-preview]`**, stock image, frame, controls, or any toolbar/stage. It only styles `[data-its-overlay]`/tokens and opt-in fullscreen attributes.

The browser harness additionally measured a **pixel max difference of 0** between:

1. stock baseline screenshot,
2. while OCR was `preparing` (no overlay yet),
3. after OCR was `ready` with transparent tokens mounted.

Stock DOM is unchanged except for one invisible absolute overlay appended beside the `<img>` and `position:relative` on its existing surface as the overlay's containing block. No wrapper, no modified image pixels, no modified button inventory.

## 2. Automated checks

### Unit / bundle / host — 31 passed

`npm test` (final source):

- Client bundle uses only `window.__ModuleLoader__.load`, requires **no** platform modules, and never calls `documentPreviews.register` or `slots.register`.
- `inject = []`; applying it works in a context with no `locale`, `documentPreviews`, or `slots` services.
- Stylesheet assertions: no stock-viewer normal rule, no gradients/checkerboard, no `dsh-ip-*`, no progress/retry/menu/OCR buttons, no selection mode; token transparency/pointer/selection rules present.
- Rotation geometry tests cover 90/180/270/0, normalization, surface swap and scale.
- Context-menu forwarding test proves token gestures are retargeted to the original stock `<img>` with coordinates preserved; non-token targets are untouched.
- Host route tests: required auth, GET/HEAD, allow-list, ETag/304, traversal/backslash/unknown/405 rejection.
- Existing OCR normalization/copy/hash/cache/geometry tests remain green.

### Real-Edge browser E2E — 21 passed

`npm run test:e2e`: Chromium Edge, real mouse/keyboard/native selection/Clipboard API/downloads, real bundled Tesseract worker on cold start, real normalized Chinese/English selection, a DOM replica built from the stock facts above.

Final observed results (`test-results/e2e/summary.json`, screenshots `evidence/browser-stock/`):

- silent OCR in progress: pixel max diff **0**; ready overlay: pixel max diff **0**; 46 English tokens, all token positions within `<0.5px` of natural-box projection.
- cold OCR diagnostics: `jobsStarted=1, cacheMisses=1, cacheWrites=1, controllersCreated=1, recognitionsStarted=1, recognitionsSucceeded=1, errors=0`.
- native English drag + Ctrl+C: `"Offline OCR turns"`.
- second unique Chinese image: same warm controller (`controllersCreated=1`, `recognitionsStarted=2`); native Chinese selection copied `"图片文字选择"` with no inserted spaces.
- reopening English image: `cacheHits=1`, `recognitionsStarted` stayed 2 (no OCR launched).
- right-click token: original menu labels `Copy image, Download, Save as..., Show in folder`, forwarding target is stock `<img>`.
- Copy Image: OS/browser image clipboard type `image/png`, pixels equal original; RGBA SHA-256 `4783d602abe17ca58bed58d4ad371d5329b01bc5fbd43ef44a01f7f8b37cb60a`.
- Download from token: 42,188 bytes, exact original fixture bytes.
- right-click uncovered image area: direct stock behavior.
- `+`/`0`/`1` with an unrelated competing `role=menuitem` menu present: zoom state still correctly reaches fixed 50%, fit-width, fixed 100%; overlay tracks image.
- `R`: 90→180→270→0, original and overlay aligned at each step; all transient inline image/surface styles removed at 0.
- `F`: native fullscreen active, section fills viewport, overlay aligned; `Escape` restores pane and alignment.
- stock Ctrl+wheel zoom (width grew >2×) + stock drag panning: scroll `[240,220] → [300,260]`, overlay aligned.
- arrow panning works; stock hover-revealed zoom-out and Fit width dropdown work; overlay follows live pane resize `550.4 → 615.0 px` and back.
- `no_text.png`: status `empty`, no overlay, no extra buttons.
- page reload with plugin auto-enabled: IndexedDB cache hit, `recognitionsStarted=0`, `controllersCreated=0`, no OCR launched.

## 3. Real DSH Desktop verification

The final package was installed into the active desktop profile via the profile's plugin command after backing up its package/config/lock files outside the repository. The renderer was reloaded (Ctrl+R) and the installed `lib/client.js` hash was compared to the built artifact.

Final built client: **124,570 bytes**, SHA-256 `9b5eff359b77d84e65f63f423464bdc8132e30c4b85d94fe8d76faf08d79e687`.

After installing the final tarball, the desktop profile's installed `lib/client.js` hash matched that value exactly. The reloaded renderer was smoke-checked in `evidence/dsh-desktop/v030-final-installed-smoke.json`: stock image count 1, old plugin viewer count 0, OCR status `ready`, image and overlay rects both `[716,347.07,551.43,243]`, radius `12px`, padding `12px`, only 3 stock controls, 0 extra top buttons, overlay `pointer-events:none`/transparent, diagnostics `cacheHits=2, recognitionsStarted=0, errors=0`.

### 3.1 Appearance and invisibility

- Opened `demo_screenshot.png` from real Files tab after installing v0.3.0. Header no longer offers a plugin viewer; stock Image renderer is used. Old `[data-its-viewer]` count = **0**, stock `[data-image-preview]` = **1**.
- Live DOM: image rect `[716.0001,347.0714,551.4286,243.0000]`, overlay rect after final alignment fix exactly `[716.0001,347.0714,551.4286,243.0000]`; stock frame padding `12px`, image radius `12px`, frame background `rgba(0,0,0,0)`, no background-image.
- Overlay computed background `rgba(0,0,0,0)`, border `0px`, box-shadow `none`, pointer-events `none`; tokens text fill transparent, only tight token boxes pointer-events auto/text cursor.
- Stock controls array = `["Zoom out","Choose zoom","Zoom in"]`; no top buttons, no OCR buttons/menus/progress/retry node. Screenshot `evidence/dsh-desktop-v0.3.0/01-stock-viewer-with-invisible-ocr-ready.webp`.
- Real DOM alignment JSON saved at `evidence/dsh-desktop/v030-fixed-overlay.json`; artifacts under evidence are CUA captures and can contain transient desktop/devtools thumbnails outside/over the pane's blank top margin, but the stock viewer region itself matches measured stock geometry/styles.

### 3.2 Automatic OCR, caching, reuse

- First `demo_screenshot` open after upgrade: `status=ready`, one overlay, `imagesSeen=1,jobsStarted=1,cacheHits=1,cacheMisses=0,controllersCreated=0,recognitionsStarted=0,errors=0`. Existing normalized IndexedDB cache from v0.2.0 was reused; no worker/recognition launched. This also confirms schema/cache compatibility.
- Created unique content-hash copies for cold testing (temporary files removed afterward). On the **exact final installed artifact** (`9b5eff…`, after reload):
  - unique mixed zh/en copy C: `status=ready`, `controllersCreated=1, recognitionsStarted=1, recognitionsSucceeded=1, cacheMisses=1, cacheWrites=1, overlaysMounted=3, errors=0` (`evidence/dsh-desktop/v030-final-artifact-cold-c.json`).
  - second unique English copy D: `controllersCreated` stayed **1**, `recognitionsStarted=2`, `recognitionsSucceeded=2`, `cacheMisses=2`, `cacheWrites=2`, `errors=0` (`v030-final-artifact-cold-d.json`) → warm controller/worker reused.
  - after renderer reload with that unique image open: `jobsStarted=2,cacheHits=2,cacheMisses=0,controllersCreated=0,recognitionsStarted=0` → persisted IndexedDB hit and zero recognition.
- No OCR UI was added; progress is never rendered, only internal state attributes/diagnostics.

### 3.3 Native selection / Ctrl+C

- Real CUA window-directed mouse drag over the live stock image selected exactly the blue-highlighted `Offline OCR turns`; Ctrl+C put `"Offline OCR turns"` on the real Windows clipboard (`evidence/dsh-desktop-v0.3.0/english-clipboard.txt`, screenshot `02-english-native-selection.webp`).
- Chinese unique fixture (cold OCR, 82 tokens): drag across title selected blue `图片文字选择`; Ctrl+C clipboard was exactly `图片文字选择` (6 chars, zero spaces between Han characters). Evidence `08-chinese-native-selection.webp`, `chinese-clipboard.txt`.
- Final installed build after cleanup also re-tested English drag/Ctrl+C: `"Offline OCR turns"` (`final-english-clipboard.txt`, `16-final-build-native-selection.webp`).

### 3.4 Right-click regression: live menu

Right-click CUA on a transparent token `pixels` while OCR overlay was active opened the genuine DSH shared image menu at the pointer:

```
Copy image
Download
Save as...
Show in folder
```

Screenshot: `evidence/dsh-desktop-v0.3.0/03-right-click-on-ocr-token-stock-menu.webp` — menu overlays the stock image; no plugin menu exists. Right-click on uncovered baseline area earlier was also re-checked as direct stock image event.

### 3.5 Copy Image writes real pixels

Clicked the live menu's **Copy image** on the token menu. DSH showed its own **Copied** toast. `PIL.ImageGrab.grabclipboard()` read a real PNG image from the Windows clipboard:

- size 1180×520 RGB (same as original fixture);
- saved clipboard image: `evidence/dsh-desktop-v0.3.0/04-windows-clipboard-after-copy-image.png`;
- Pillow pixel diff against `test/fixtures/demo_screenshot.png`: bbox `None`, mean absolute RGB `[0.0, 0.0, 0.0]`, extrema all `(0,0)`, `tobytes()` equal **True**.

Therefore Copy Image copied original image pixels, not OCR text. Plugin code contains no image-copy implementation; the stock target went through the unmodified stock file action.

### 3.6 Download / Save as

Clicked **Download** on the live token context menu. DSH showed **Download complete · Show in folder**. Windows `Downloads\demo_screenshot.png` appeared (42,188 bytes) and its SHA-256 `e40742d2faa26306e4790cf318cd021ff0ceac03ecac72e2d794b0e660a34c02` equals the fixture's SHA-256 exactly. Copy saved at `evidence/dsh-desktop-v0.3.0/07-dsh-stock-download-original.png`; toast screenshot `06-after-stock-download.webp`. The test download was removed from Downloads after verification. **Save as...** remains the stock menu row/handler (not bypassed or replaced).

### 3.7 Pan, zoom, rotation, fullscreen, keyboard shortcuts in real DSH

Readback probes are saved in `evidence/dsh-desktop/`:

- `+`: stock mode changed to fixed, `--document-zoom=0.75`; img rect `[601.71,352.07,780,225]`, overlay rect identical. Stock zoom controls remain `Zoom out/Choose zoom/Zoom in`.
- `0`: stock mode returned `fit-width`, zoom `0.52981`, img rect `[716,389.04,551.43,159.06]`, overlay rect identical; no stuck dropdown.
- `1`: stock mode fixed `zoom=1`, img rect `[472,314.57,1040,300]`, overlay rect identical; scoped dropdown selection works even with DSH's composer/model menu (`More models` role=menuitem) present in DOM.
- `R`: image transform `rotate(90deg)`, rotation state 90; img rect `[837.71,128,300,1040]`, overlay rect identical. Three more `R` presses returned to rotation 0 and upright stock layout. Screenshot `12-live-90deg-rotated-stock-and-ocr.webp`.
- `F`: real native fullscreen entered; CUA screenshot `13-live-fullscreen-rotated-stock.webp` shows dark full-window backdrop with rotated stock image centered; `Escape` returned to DSH pane (`14-after-escape-from-fullscreen.webp`), `fullscreen` state cleared to null.
- Stock drag panning at 100% zoom: dragged uncovered image area by ~80 CSS px; scrollport `scrollLeft` changed `0 → 24` (browser coalesced queued window input), image x moved `716 → 692`; overlay x moved with it to exactly `692`. `v030-before-pan.json`, `v030-after-pan.json`. Stock panning still operates and overlay stays attached.
- Stock hover zoom controls were visible and clickable in real pane; earlier direct Fit width selection reset zoom to 53% and overlay followed.
- Real Chinese fixture was fitted to window and screenshot showed stock rounded image with transparent overlay maintaining selectable title; no ghost UI from plugin.

## 4. Real-Desktop defects found and fixed during verification

1. **Cold/rapid overlay mount at pane opening animation:** first real measurement showed overlay 543.43 px wide while stock image had settled to 551.43 px — an 8 px stale scale. Cause: appended natural-size overlay temporarily caused scrollbars during the initial transform before its first paint. Fix in `ensureOverlay`: hide+`scale(0)` before append, compute geometry while out of overflow layout, then reveal and refresh on next animation frame. Re-measured live: both rectangles exactly `[716.0001,347.0714,551.4286,243.0000]`. Harness now includes live pane resize alignment check.
2. **Keyboard `0`/`1` selected the wrong global menu item:** real DOM had an unrelated app dropdown with `role=menuitem` ("More models") before the stock zoom menu. Fix in `chooseStockZoom`: scope candidates to the `role=menu` containing the stock zoom percentage presets, then choose fit or 100%. Re-tested physically with +/0/1; final build reaches expected stock zoom values with overlay aligned. Harness includes a competing menu regression check.

## 5. Final status

- Unit/bundle/host tests: **31 passed**.
- Browser E2E: **21 passed** (20 checks + summary).
- Real DSH Desktop: stock appearance/geometry, native English + Chinese selection/Ctrl+C, right-click on OCR token menu + actual Copy Image pixel equality + Download byte equality, automatic cold/hit OCR, cache persistence across reload, warm worker reuse, stock zoom via shortcuts, R/F/Escape, and panning all verified.
- Only normal-mode DOM additions observed in live DSH: one transparent overlay inside the stock zoom surface (`data-its-overlay`), invisible status/rotation data attributes, and inline `position:relative` on that surface. No DSH core/app.asar edits; no OCR buttons, selection modes, progress bars, custom menus, or replacement viewer.
