# Third-party notices

`dsh-image-text-select` is a local, MIT-licensed plugin. It is not an official DeepSeek product. The package redistributes the following open-source components or adaptations; their licenses remain with their respective authors.

Version `0.5.1` carries the v0.5.0 runtime unchanged: it keeps the v0.3.0 stock-first architecture and v0.4.0 downloadable Tesseract language models, adding local missing-language detection/offers and the pinned OSD/legacy-core assets they require. The plugin enhances DSH's stock viewer from outside and does not import, copy, or redistribute the reference plugin's viewer code. The `osd` asset is bundled locally; downloadable language models remain unbundled.

## Historical reference (not bundled code)

- **Project:** [`VFVrPQ/dsh-preview-image`](https://github.com/VFVrPQ/dsh-preview-image), npm `dsh-preview-image@0.1.1`
- **Pinned revision inspected and vendored:** commit `5f118c2edb65f9d8283d21fc70b141d40ac2104e` (2026-11-18). The unmodified reference checkout, including its tests and license, is kept at `vendor/upstream-preview-image/` in the source project and is not included in the installed tarball.
- **License:** MIT, Copyright (c) 2026 VFVrPQ. Full text: [`licenses/MIT-VFVrPQ-dsh-preview-image.txt`](licenses/MIT-VFVrPQ-dsh-preview-image.txt).
- **Prior releases only:** v0.1.0/v0.2.0 adapted that project's viewer helpers, toolbar/icon layout, and locale structure. v0.3.0 neither uses those viewer portions nor presents itself as that plugin. The vendored checkout and license copy are retained for project history/attribution only. Current OCR preprocessing, controller, normalized result, cache, copy logic, selectable DOM text layer, stock-viewer observer, rotation layout helper, context-menu forwarding, and host asset route are original to `dsh-image-text-select`.

## OCR engine and runtime (bundled locally)

| Component | Version | Source | Declared license | Redistributed files |
|---|---|---|---|---|
| `tesseract.js` | 7.0.0 | [naptha/tesseract.js](https://github.com/naptha/tesseract.js), npm `tesseract.js@7.0.0` | Apache-2.0 (`LICENSE.md` in package) | Browser client code bundled into `lib/client.js`; `assets/runtime/worker.min.js` |
| `tesseract.js-core` | 7.0.0 | [naptha/tesseract.js-core](https://github.com/naptha/tesseract.js-core), npm `tesseract.js-core@7.0.0` (pinned explicitly; do not confuse with the older npm `latest` tag 6.1.2) | Apache-2.0 (`LICENSE` in package) | `tesseract-core-relaxedsimd-lstm.wasm.js`, `tesseract-core-simd-lstm.wasm.js`, `tesseract-core-lstm.wasm.js`, `tesseract-core-relaxedsimd.wasm.js`, `tesseract-core-simd.wasm.js`, `tesseract-core.wasm.js` |
| `@tesseract.js-data/eng` | 1.0.0 | npm package metadata points at [naptha/tessdata](https://github.com/naptha/tessdata); file flavor `4.0.0_best_int` | MIT as declared in the package's `package.json` by author Balearica; the npm tarball carries no separate license file | `assets/lang/eng.traineddata.gz` |
| `@tesseract.js-data/chi_sim` | 1.0.0 | same as above | MIT as declared in the package's `package.json`; no separate license file in the npm tarball | `assets/lang/chi_sim.traineddata.gz` |
| `@tesseract.js-data/osd` | 1.0.0 | npm package `@tesseract.js-data/osd@1.0.0` (pinned exact; metadata points at [naptha/tessdata](https://github.com/naptha/tessdata)); file flavor `4.0.0_best_int` | MIT as declared in the package's `package.json` by author Balearica; the npm tarball carries no separate license file | `assets/lang/osd.traineddata.gz` |

The full Apache License 2.0 text supplied by `tesseract.js-core` is reproduced at [`licenses/Apache-2.0.txt`](licenses/Apache-2.0.txt). The `tesseract.js` distribution includes its own third-party modules (for example `idb-keyval`, `bmp-js`, `zlibjs`, `wasm-feature-detect`, and `regenerator-runtime`); its source package and license notices are identified by the version and integrity hash recorded in `package-lock.json` in the source project.

## Downloadable language models (not bundled)

The following models are **not redistributed in the plugin tarball**. They are optional, catalog-pinned data files downloaded by the local DSH host only after an explicit Download click, an offer's explicit **Download & activate** click, or while the user explicitly enabled silent auto-download. Each source is the npm package `@tesseract.js-data/<code>@1.0.0`, flavor `4.0.0_best_int`, fetched from `https://cdn.jsdelivr.net/npm/@tesseract.js-data/<code>@1.0.0/4.0.0_best_int/<code>.traineddata.gz`. Package metadata declares MIT (author Balearica; repository metadata points to `naptha/tessdata`); the model packages carry no separate license file. The built-in catalog records each exact expected compressed byte count and SHA-256 and rejects any download that does not match.

| Catalog code | Pinned package | Expected bytes | SHA-256 |
|---|---|---:|---|
| `deu` | `@tesseract.js-data/deu@1.0.0` | 1,333,102 | `306c4280d0cbed46fbff727486bd43b92730181bae80f56941a091f363bdf28b` |
| `fra` | `@tesseract.js-data/fra@1.0.0` | 707,406 | `d611139672b3752c7097e671e4a1d9209dfd37f2aeb081ef6487fba3351e9255` |
| `spa` | `@tesseract.js-data/spa@1.0.0` | 2,100,190 | `40be52f97b5d4eb7460073dc1f94cd546b27150333c0bf854ed7e7132db6bceb` |
| `ita` | `@tesseract.js-data/ita@1.0.0` | 1,660,998 | `f702fcfad297ce028ede3626d1467b67939f23ff23595f9badd54681cf25a4d3` |
| `por` | `@tesseract.js-data/por@1.0.0` | 1,392,239 | `dacebc1386ddaaf8389f81094236cca0d690897cde693d48cbdaa881c86e2b4c` |
| `jpn` | `@tesseract.js-data/jpn@1.0.0` | 2,030,256 | `2b63ebfbf1484de4a08ce53b29ef98a1c17658a93cbd38acb665d7d316d0be88` |
| `kor` | `@tesseract.js-data/kor@1.0.0` | 1,572,336 | `78c21276ab14c9bb734d83be1055d9fe5469a4e7e977c51ad385be5737e61126` |
| `rus` | `@tesseract.js-data/rus@1.0.0` | 2,679,598 | `f51f5edc992249ff9b70a227b22f242dfa47b2b1bbc7ae0ea74908640c101f6a` |
| `nld` | `@tesseract.js-data/nld@1.0.0` | 3,005,696 | `a2d904b6ddc4feb0d31ecfcd7361a554102e7aa2e278c54f4fc029e0d0815571` |
| `vie` | `@tesseract.js-data/vie@1.0.0` | 1,423,003 | `2284f610f262a1b19ec8df9f196b9ff6ce38ddb4a66329e998941df4b8961c8d` |

## Baked asset checksums

These are the exact bytes copied into `assets/runtime/` and `assets/lang/` by `scripts/build.mjs`. `assets/runtime-manifest.json` records additional package/version metadata used by the host allow-list.

| Runtime file | Bytes | SHA-256 |
|---|---:|---|
| `runtime/worker.min.js` | 111,307 | `576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d` |
| `runtime/tesseract-core-relaxedsimd-lstm.wasm.js` | 3,905,767 | `861a536cf9ef8e63cb644d57bab39c388f37f7d6b6f60024b741c5f6b39a59b3` |
| `runtime/tesseract-core-simd-lstm.wasm.js` | 3,899,472 | `c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38` |
| `runtime/tesseract-core-lstm.wasm.js` | 3,896,484 | `eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680` |
| `runtime/tesseract-core-relaxedsimd.wasm.js` | 4,697,227 | `843074aa5bad1cc6421b74a86201768ced9f244795e4d81435435a61a40ce535` |
| `runtime/tesseract-core-simd.wasm.js` | 4,690,932 | `6b61ef4e911b5cf57e656bbfe983d6e2b3711a02dd164154ddda064566e8e09d` |
| `runtime/tesseract-core.wasm.js` | 4,687,944 | `0bc6ce3e5fbbd0cd89706cf2fd70960e3372f4f01ee24265b26990808aaeb286` |
| `lang/eng.traineddata.gz` | 2,952,873 | `45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91` |
| `lang/chi_sim.traineddata.gz` | 1,718,768 | `b8a23f10c7de500891eb458a8adc9cc58ab7f242f08b7d149f5e9aea4ad5db7c` |
| `lang/osd.traineddata.gz` | 4,320,130 | `be028ddaac8b03402b92cbf526075c068ec39a9f1dbbcd7536dddb9b22209934` |

The reference viewer's `LICENSE` is also preserved at `vendor/upstream-preview-image/LICENSE` in the source project.
