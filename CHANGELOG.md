# Changelog

All notable changes to `dsh-image-text-select` are recorded here. The project follows [Semantic Versioning](https://semver.org/).

## [0.5.1] - 2026-12-24

### Added

- Declared **DSH 0.3.0-rc.5** as `compatible` in `dsh.compatibility.dshReleases`, alongside the previously verified `0.3.0-rc.4`. `engines.dsh: ">=0.2.3"` and all authenticated host routes are unchanged.
- Real-app rc.5 verification coverage for Settings → OCR Languages, bundled English OCR, native drag-selection and Ctrl+C clipboard copy, the shared Japanese missing-language Toast, verified HTTPS model download, atomic activation, and immediate Japanese re-OCR. The downloaded `jpn` model was 2,030,256 bytes with SHA-256 `2b63ebfb…d0be88`.

### Changed

- Compatibility-only release metadata and documentation. Runtime OCR, overlay, selection/copy, settings, downloader, routes, cache keys, and offer behavior are identical to v0.5.0.
- Existing installed language packs and active/declined state remain untouched by the package upgrade.

### Verification

- Existing automated suites pass unchanged: 69 unit/bundle/host checks and 58 real-Edge browser checks.
- Actual **DeepSeek Harness Desktop 0.3.0-rc.5** (Electron/Chrome 152, isolated profile and workspace) loaded the packed plugin, showed the expected OCR settings defaults, recognized the English fixture into 33 selectable tokens, copied `Offline OCR turns pixels` via native selection, offered Japanese through DSH's shared Toast, and after **Download & activate** re-recognized the visible fixture into 101 Japanese tokens with zero OCR errors. Details are in [VERIFY.md](VERIFY.md).

## [0.5.0] - 2026-12-20

### Added

- **Opt-out missing-language offers (Ask by default).** After a first automatic OCR pass produces low-confidence tokens (mean token confidence below 70, at least one token), a short-lived dedicated local Tesseract.js OSD worker runs off the warm OCR path. Only high-confidence `Korean`/Hangul, `Cyrillic`, and `Japanese`/kana script results (OSD score `>= 0.5`) map to `kor`, `rus`, or `jpn`; Han-only and Latin-script results never offer. Clean `eng`/`chi_sim` and no-text images do not pay for detection.
- **Shared DSH Toast pop-out.** The plugin registers a `shell.overlay` list entry and renders DSH's shared `@deepseek-ai/dsh-client-ui-primitives/client` `Toast` in a body portal (top-center, theme-aware, hold 13 s plus fade). `@deepseek-ai/dsh-client-ui-primitives` is added to `dsh.client.inject`, the build externalizes the Toast module, and nothing is added to the stock viewer DOM. No OS notification or separate window is used.
- **English and Simplified Chinese offer copy/actions.** Copy says local detection is a guess and activation adds the language to OCR; inline actions are **Download & activate**, **Not now**, and **Don't ask again for <language>**.
- **Host-persisted offer preferences and per-language suppression.** New state fields `offerMissingLanguagePacks` (default `true` for fresh and legacy-missing state), `autoDownloadDetected` (default `false`), and `declinedLanguageOffers` (default `[]`). Settings → OCR Languages adds **Offer to download missing OCR language packs when detected** (checked by default) and **Download and activate automatically without asking** (unchecked by default, disabled while offers are off). `POST preferences` now accepts any non-empty subset of the three boolean preferences; a new `POST decline {code}` action permanently suppresses offers for that downloadable code. All new fields have typed validation, corrupt-state safe defaults, and atomic persistence.
- **One-shot offer activation and silent auto intent.** `POST download {code, intent}` accepts `manual` (default), `offer`, or `auto`. Offer acceptance always installs + activates atomically on success even when `activateAfterDownload` is off. Auto mode is host-gated by both opt-ins and decline state; unchecking offers or the auto tick cancels in-flight `auto` jobs and prevents auto-activation, while manual jobs are unaffected. Failure/cancellation never activates anything and never loops offers.
- **Pinned local OSD asset + Legacy core.** Added exact dependency `@tesseract.js-data/osd@1.0.0` (`4.0.0_best_int/osd.traineddata.gz`, 4,320,130 bytes, SHA-256 `be028dda…`) and the three Legacy `tesseract.js-core@7.0.0` browser variants needed by `worker.detect()`. They are build-verified, recorded in `assets/runtime-manifest.json`, and served only by the existing authenticated immutable asset route; `osd` is not a downloadable catalog code.
- **Language fixtures and tests.** Added real Japanese/Korean/Russian paragraph fixtures plus pinned test-only model bytes. Unit coverage adds 17 checks for defaults/migration/validation, script mapping/confidence gating, poor-OCR trigger, OsdDetector lifecycle, eligibility/dedupe/suppression/one-at-a-time/auto state transitions, one-shot activation, auto cancellation, copy, management UI, and asset allow-list. New real-Edge E2E adds 23 checks for default Ask, opt-out zero detection/requests and immediate Toast withdrawal, Not now, Don't ask again, accept/download/activate/re-OCR/reload/full-host-restart offline for Japanese/Korean/Russian, failure, cancel, silent auto mode, in-flight auto cancellation, and Simplified Chinese copy.

### Changed

- Detection decisions are keyed by image content hash + active-language fingerprint + catalog code; OSD results are cached in renderer memory per hash + fingerprint (bounded 64), and `Not now` snoozes a code only for the renderer session while permanent decline lives in host state. Offer coalescing allows at most one visible Toast; other languages defer in a queue.
- `LanguageSettingsStore` normalizes the new status fields, preserves manual `download(code)` semantics, and adds `acceptOffer(code)`, `autoDownload(code)`, `declineOffer(code)`, `setOfferMissingLanguagePacks`, `setAutoDownloadDetected`, and partial `setPreferences`. Existing active-set transitions, worker reuse/swap, visible-image rerun, cache isolation, and download polling are reused unchanged.
- Existing `activateAfterDownload` behavior remains for manual downloads. Accepting an offer keeps all existing active languages and adds the new one in canonical catalog order; there is deliberately no hard two-active-language cap and no automatic deactivation/migration of existing choices.
- `scripts/build.mjs` allow-list/runtime manifest, `scripts/pack.mjs` required files, package metadata/lockfile, README, VERIFY, and THIRD_PARTY_NOTICES updated for v0.5.0. The v0.4.1 `engines.dsh: ">=0.2.3"` and authenticated route declarations remain.

### Security / privacy

- The renderer sends only catalog codes plus a validated `manual|offer|auto` intent and typed preference values; no request accepts a URL, path, hash, or filename. Existing HTTPS-pinned source, byte-size cap, content/size/SHA-256 verification, atomic state/pack writes, same-origin JSON checks, and 16 KiB body cap remain intact.
- OSD/OCR detection and recognition are local renderer work; `osd` and Legacy core assets come from authenticated local routes. Model network I/O occurs only after manual Download, explicit offer acceptance, or explicit silent-auto opt-in. No image pixels or OCR text leave the device; no telemetry is added.

### Preserved

- Stock viewer DOM/appearance/gestures, transparent overlay, right-click menu, Copy image pixels, byte-identical Download, silent automatic OCR, warm OCR worker behavior, cache isolation, downloadable language management, and all existing v0.4.2 tests. Existing 52 unit checks and 35 real-Edge E2E checks still pass alongside the new coverage.

## [0.4.2] - 2026-12-20

### Added

- **Automatic activation after a successful language-pack download**, on by default and opt-out through the new **Settings → OCR Languages** checkbox **Activate language packs after download.** Matching Simplified Chinese copy and a hint are included. Fresh and migrated installations default to enabled; only an explicit persisted `false` disables it.
- The host status and authenticated management API now expose the persisted `activateAfterDownload` preference (`POST preferences` with a boolean `activateAfterDownload`; invalid non-boolean values are rejected). The settings store publishes it in its snapshot and exposes `setActivateAfterDownload(enabled)`.
- Unit coverage for fresh/legacy state defaults, explicit opt-out across manager/store restarts, enabled and disabled download commits, canonical ordering with existing active languages preserved, in-flight preference changes honored at commit, failures/cancellation/corrupt data/idempotent installs leaving activation unchanged, API validation, store snapshots and errors, and management UI copy/rendering in English and Chinese.
- Browser E2E coverage for the checked default, preference-save failure reporting, verified download auto-activation with worker-set transition and OCR rerun for a displayed image, opt-out persistence across renderer reload, disabled download remaining inactive, re-enabling without retroactive activation, and all existing manual offline language behavior.

### Changed

- A verified successful download now commits installation and automatic activation together in one atomic host state write. The persisted host value is read at commit time, so changing the checkbox while a download is in flight controls that completion; toggling never activates or deactivates already installed languages.
- Already-installed languages are never activated retroactively by upgrading, enabling the preference, or an idempotent repeated Download request. Failed, cancelled, timed-out, checksum-rejected, rejected-content, and partial downloads still never activate anything.
- The existing language store subscription, dynamic `OcrController` language-set transition, worker reuse/recreation, visible-image OCR rerun, and language/model-isolated result cache are reused unchanged; no app or renderer restart is required after auto-activation.
- Documentation and package metadata updated for v0.4.2. The v0.4.1 DSH route-admission compatibility declaration (`engines.dsh: ">=0.2.3"`, authenticated routes) remains in place.

### Preserved

- Pinned built-in catalog only; HTTPS-only pinned model downloads; exact size and SHA-256 verification; atomic state and pack writes; progress, cancel, retry, remove, fallback, and at-least-one-active-language rules; no new controls inside the stock image viewer; no automatic downloading, language detection, or new download source.

## [0.4.1] - 2026-12-20

### Added

- Declared the minimum supported DSH host in `package.json` as `engines.dsh: ">=0.2.3"`. DSH and dshmarket compatibility checks now accept DSH 0.2.3 and newer and reject older hosts.
- All three plugin HTTP routes already register with `auth: "required"`. On DSH 0.2.3 and newer this enforces host route admission without changing route paths, handlers, authentication, or origin behavior.

### Changed

- Release metadata and documentation only; the OCR, selection overlay, caching, settings UI, and language-pack runtime code are identical to v0.4.0. Upgrading does not invalidate installed language packs or OCR result caches.
- The package now qualifies for removal of the catalog's HTTP-route risk disclosure. The disclosure stays in the catalog until the updated npm release is published and the listing PR is merged.

## [0.4.0] - 2026-12-18

### Added

- **Opt-in downloadable OCR language packs** managed in a plugin-owned **Settings → OCR Languages** section registered through `settings.section`. The stock image viewer gains no download buttons, progress bars, OCR menus, or language controls.
- Pinned built-in Tesseract language catalog: bundled offline `eng` + `chi_sim`; downloadable `deu`, `fra`, `spa`, `ita`, `por`, `jpn`, `kor`, `rus`, `nld`, and `vie`, each with model version/source package, expected bytes, SHA-256, and MIT license.
- Language manager UI showing bundled/installed/not-installed state, expected size/model/source/license, Download, determinate progress, Cancel, Retry, Remove, and multi-select active languages (at least one must remain active). Copy is available in English and Simplified Chinese.
- Host-side authenticated management API (`status`, `download`, `cancel`, `remove`, `active`) and a catalog-validated authenticated model route. Downloads are HTTPS-only from the pinned jsDelivr package path, body/JSON capped, exact-size checked, SHA-256 verified, written under `tmp/`, fsynced, and atomically renamed into a content-addressed cache path outside the plugin package, `node_modules`, and `app.asar`.
- Durable host-persisted installed/active state under `$DSH_HOME/cache/dsh-image-text-select/language-packs`, with atomic state writes, restore-on-restart, cleanup of stale temporary files, corrupt-state quarantine, missing/corrupt file reconciliation, and safe fallback for removed or updated packs.
- Dynamic `OcrController` language-set transitions: reuse the warm worker for an identical language/model fingerprint; discard and lazily recreate it only when active languages or pinned model identities change; cancel stale worker creation/recognition; rerun OCR once for a visible displayed image under the new set.
- Normalized-result cache keys now include all active language codes plus model version and SHA-256 identity, keeping the same image isolated across `eng`, `eng+deu`, `deu`, and other sets.
- German OCR fixture plus test-only pinned `deu` model bytes for real-Tesseract browser E2E. New unit tests cover catalog validation, safe paths, download success/failure/cancel/checksum/size/network cases, persistence, updates, removal, route traversal, cache-key isolation, worker transitions, and settings-store normalization.
- New browser E2E covers real download button/progress/cancel/network failure/checksum failure/retry, offline German recognition, combined English+German, native German Ctrl+C, cache isolation and revisit hits, fresh-context offline persistence with empty IndexedDB, and removal with bundled fallback.

### Changed

- Client bundle now uses host-provided React only for the settings section, injects `slots`/`locale`, and registers exactly one `settings.section` in addition to the invisible stock enhancer.
- OCR worker model downloads now use `/_dsh-image-text-select/language-models/` for both bundled and installed catalog models; the original `/_dsh-image-text-select/assets/` route and its exact six-file allow-list remain unchanged.
- v0.4.0 normalized-result cache entries use a new model-aware key. Existing v0.3.0 entries are ignored and naturally age out under the 64-entry limit.
- Documentation, third-party notices, and package contents updated for v0.4.0; `CHANGELOG.md` remains included in the npm package.

### Preserved

- Stock viewer appearance, geometry, gestures, right-click menu, Copy image pixels, byte-identical Download, invisible silent OCR, overlay alignment, native English/Chinese selection, worker reuse, and existing 21 browser checks.

## [0.3.0] - 2026-12-18

### Changed

- **Stock-first architecture.** Stopped registering a document renderer, sidebar slot, locale dictionaries, React viewer, toolbar, or selection modes. DSH's built-in `ImageBody` now remains the actual viewer.
- Added an invisible DOM enhancer that observes stock right-sidebar images, runs automatic local OCR, and appends a transparent native-selectable text layer beside the stock `<img>`.
- Restored the stock viewer's background, fit-width behavior, spacing, rounded image, hover-revealed zoom controls, and interactions. No plugin stage, toolbar, metadata strip, progress line, retry chip, or overflow menu is rendered.
- Kept automatic OCR silent and local, with the existing memory + IndexedDB cache, warm worker/controller reuse, Chinese/English models, bounded preprocessing, and normalized result contract.
- Added `CHANGELOG.md` to the source repository and npm package.

### Fixed

- **Right-click regression:** right-clicking the image or an OCR token now opens DSH's original image context menu (`Copy image`, `Download`, `Save as...`, `Show in folder`). Token gestures are forwarded to the original stock `<img>` target; the plugin does not create a menu or copy implementation.
- **Copy Image / Download Image:** Copy Image copies the original image pixels (not OCR text), and Download saves the original image bytes.
- **Overlay alignment:** the transparent layer follows stock fit-width, zoom, pane resize, scrolling, and panning. It is hidden and zero-scaled until its first valid transform is installed, avoiding transient scrollbar-induced stale scaling.
- **Keyboard zoom menu scoping:** `0` (Fit width) and `1` (100%) target only the stock zoom dropdown's own entries and ignore unrelated app menus.

### Added

- Invisible keyboard accelerators on the stock viewer: `+`/`-` stock zoom, `0` fit width, `1` 100%, `R` quarter-turn rotation, `F`/`Esc` fullscreen, and arrow-key panning.
- Pure rotation-layout geometry and context-menu forwarding tests.
- Stock-viewer browser harness covering silent OCR, native selection/copy, right-click token menu, pixel-accurate Copy Image, byte-exact download, zoom/pan/rotation/fullscreen, pane resize, no-text handling, cache hits, and worker reuse.
- `VERIFY.md` record of unit, browser, and real DSH Desktop verification, including measured stock geometry and clipboard/image-byte comparisons.

## [0.2.0] - 2026-12-18

### Changed

- Switched the then-custom viewer to a quieter solid-token stage and automatic zero-click OCR scheduling.
- Added ambient transparent selection tokens, cache-first reopen, warm worker reuse, localized status announcements, and a compact overflow menu.

### Fixed

- Added epoch/run guards so stale OCR results from a previous image cannot update the current image.
- Preserved CJK/Latin spacing normalization and native copy handling for mixed Chinese/English selections.

## [0.1.0] - 2026-12-18

### Added

- Initial local, offline OCR text selection plugin for DSH right-sidebar image previews.
- Bundled Tesseract.js worker/core and English + Simplified Chinese traineddata served through an authenticated, allow-listed local asset route.
- Explicit Select text / Done workflow, Copy all, normalized result cache, and project test harness.
