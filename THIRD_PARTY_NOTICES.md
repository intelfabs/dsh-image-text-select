# Third-party notices

`dsh-image-text-select` is a local, MIT-licensed plugin. It is not an official DeepSeek product. The package redistributes the following open-source components or adaptations; their licenses remain with their respective authors.

Version `0.3.0` removes the forked image viewer entirely. The plugin now enhances DSH's stock viewer from outside and does not import, copy, or redistribute the reference plugin's viewer code. The bundled OCR component versions, files, and checksums below are unchanged from `0.1.0`/`0.2.0`.

## Historical reference (not bundled code)

- **Project:** [`VFVrPQ/dsh-preview-image`](https://github.com/VFVrPQ/dsh-preview-image), npm `dsh-preview-image@0.1.1`
- **Pinned revision inspected and vendored:** commit `5f118c2edb65f9d8283d21fc70b141d40ac2104e` (2026-11-18). The unmodified reference checkout, including its tests and license, is kept at `vendor/upstream-preview-image/` in the source project and is not included in the installed tarball.
- **License:** MIT, Copyright (c) 2026 VFVrPQ. Full text: [`licenses/MIT-VFVrPQ-dsh-preview-image.txt`](licenses/MIT-VFVrPQ-dsh-preview-image.txt).
- **Prior releases only:** v0.1.0/v0.2.0 adapted that project's viewer helpers, toolbar/icon layout, and locale structure. v0.3.0 neither uses those viewer portions nor presents itself as that plugin. The vendored checkout and license copy are retained for project history/attribution only. Current OCR preprocessing, controller, normalized result, cache, copy logic, selectable DOM text layer, stock-viewer observer, rotation layout helper, context-menu forwarding, and host asset route are original to `dsh-image-text-select`.

## OCR engine and runtime (bundled locally)

| Component | Version | Source | Declared license | Redistributed files |
|---|---|---|---|---|
| `tesseract.js` | 7.0.0 | [naptha/tesseract.js](https://github.com/naptha/tesseract.js), npm `tesseract.js@7.0.0` | Apache-2.0 (`LICENSE.md` in package) | Browser client code bundled into `lib/client.js`; `assets/runtime/worker.min.js` |
| `tesseract.js-core` | 7.0.0 | [naptha/tesseract.js-core](https://github.com/naptha/tesseract.js-core), npm `tesseract.js-core@7.0.0` (pinned explicitly; do not confuse with the older npm `latest` tag 6.1.2) | Apache-2.0 (`LICENSE` in package) | `tesseract-core-relaxedsimd-lstm.wasm.js`, `tesseract-core-simd-lstm.wasm.js`, `tesseract-core-lstm.wasm.js` |
| `@tesseract.js-data/eng` | 1.0.0 | npm package metadata points at [naptha/tessdata](https://github.com/naptha/tessdata); file flavor `4.0.0_best_int` | MIT as declared in the package's `package.json` by author Balearica; the npm tarball carries no separate license file | `assets/lang/eng.traineddata.gz` |
| `@tesseract.js-data/chi_sim` | 1.0.0 | same as above | MIT as declared in the package's `package.json`; no separate license file in the npm tarball | `assets/lang/chi_sim.traineddata.gz` |

The full Apache License 2.0 text supplied by `tesseract.js-core` is reproduced at [`licenses/Apache-2.0.txt`](licenses/Apache-2.0.txt). The `tesseract.js` distribution includes its own third-party modules (for example `idb-keyval`, `bmp-js`, `zlibjs`, `wasm-feature-detect`, and `regenerator-runtime`); its source package and license notices are identified by the version and integrity hash recorded in `package-lock.json` in the source project.

## Baked asset checksums

These are the exact bytes copied into `assets/runtime/` and `assets/lang/` by `scripts/build.mjs`. `assets/runtime-manifest.json` records additional package/version metadata used by the host allow-list.

| Runtime file | Bytes | SHA-256 |
|---|---:|---|
| `runtime/worker.min.js` | 111,307 | `576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d` |
| `runtime/tesseract-core-relaxedsimd-lstm.wasm.js` | 3,905,767 | `861a536cf9ef8e63cb644d57bab39c388f37f7d6b6f60024b741c5f6b39a59b3` |
| `runtime/tesseract-core-simd-lstm.wasm.js` | 3,899,472 | `c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38` |
| `runtime/tesseract-core-lstm.wasm.js` | 3,896,484 | `eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680` |
| `lang/eng.traineddata.gz` | 2,952,873 | `45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91` |
| `lang/chi_sim.traineddata.gz` | 1,718,768 | `b8a23f10c7de500891eb458a8adc9cc58ab7f242f08b7d149f5e9aea4ad5db7c` |

The reference viewer's `LICENSE` is also preserved at `vendor/upstream-preview-image/LICENSE` in the source project.
