# Changelog

All notable changes to `dsh-image-text-select` are recorded here. The project follows [Semantic Versioning](https://semver.org/).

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
