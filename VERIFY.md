# Verification · v0.4.2 automatic language-pack activation

Verified on **2026-12-20** against **DSH Desktop 0.3.0-rc.4 / DSH Web 0.3.0-rc.4**. No DSH core file or `app.asar` was modified. Raw screenshots, logs, downloaded test models, and measurement JSON remain local verification artifacts; they are not committed and are not part of the npm package.

## 0. Baseline reconciliation

The repository root's checked-out `main` was not itself the stated v0.4.1 baseline: its `package.json`, `package-lock.json`, existing `dist/dsh-image-text-select-0.4.0.tgz`, and tarball manifest reported **0.4.0**, with separate uncommitted hit-box draft changes. The actual **v0.4.1** baseline exists on `release/0.4.1`, checked out in `.scratch/release-0.4.1`: package and lock are `0.4.1`, `CHANGELOG.md` has the `0.4.1` entry, `engines.dsh` is `>=0.2.3`, and `dist/dsh-image-text-select-0.4.1.tgz` plus its manifest/checksum report `dsh-image-text-select@0.4.1`. That tarball (9,139,017 bytes, SHA-256 `0c25755056a757ea60917170e7f044380b2c6a21fa089ec39d9b5b43724a8b4d`) and its manifest/checksum were copied to `backups/release-0.4.1/` before work. The implementation and release were made from the clean v0.4.1 worktree; the unrelated draft changes on `main` were left untouched.

## 1. Automated results

### Unit / bundle / host — 52 passed

`npm test` runs 52 checks. The v0.4.1 baseline ran 44; v0.4.2 adds eight tests in `test/unit/languages.test.mjs`.

- **Preference defaults/migration:** fresh manager state and client fallback snapshot default `activateAfterDownload` to `true`; a legacy saved state with the field missing migrates to `true` and is rewritten; only an explicit saved boolean `false` disables it; malformed values fall back to enabled. A migrated installation with installed-but-inactive German keeps German inactive.
- **Persistence/API:** explicit `false` survives manager restart and a fresh settings store reading host status. `POST preferences {activateAfterDownload:boolean}` accepts only booleans, rejects invalid values with 400 `INVALID_SETTING` without mutating state, enforces same-origin, and reports `activateAfterDownload` in status. The client store exposes it in snapshots, posts changes, emits notifications, keeps the previous host value on failure, and rejects invalid local input before posting.
- **Enabled/disabled download commits:** a successful verified download with the preference enabled installs German and changes active from `eng+chi_sim` to `eng+chi_sim+deu` (canonical catalog order, no duplicate); preserving an existing `chi_sim` selection while German is inactive and French completes yields `chi_sim+fra` only. Disabled downloads install without activation; enabling later and disabling after manual activation do not retroactively activate or deactivate installed languages.
- **In-flight preference:** tests slow a real stream, change the persisted host preference while bytes are still arriving (enabled→disabled and disabled→enabled), then verify the completion honors the value at commit time and writes installation, active set, and preference together.
- **Failure/idempotence:** checksum, truncation, oversize, content-type, HTTP, network, and cancellation cases leave active unchanged; a successful manual Retry activates when enabled. Repeating `startDownload` for an already-installed but inactive language returns 200 without network or reactivation. The existing removal/fallback, missing-file reconciliation, corrupt-state quarantine, catalog update cleanup, route traversal checks, model-route tests, worker reuse/change/cancellation, cache-key isolation, and OCR runtime tests remain green.
- **Management UI:** server-rendered component checks verify the new checkbox is present and checked by default, unchecked for an explicit false snapshot, has the exact English label “Activate language packs after download.” plus hint, has matching Simplified Chinese copy/hint, and renders only plugin management markup. Matching English/Chinese dictionary key sets are enforced.

### Real-Edge browser E2E — 35 passed checks

`npm run test:e2e` runs the original stock suite (21 checks) followed by the updated language suite (14 checks).

#### Original stock-viewer suite: 21 passed, no regression

Silent preparing/recognizing/ready pixel parity, one direct stock `<img>` plus transparent overlay, no added controls/menu, cold OCR/cache/worker reuse, native English and Chinese drag+copy, stock right-click menu with Copy image pixel identity and byte-identical Download, keyboard zoom/rotation/fullscreen/pan, live resize, no-text silence, and reload cache persistence all still pass.

#### Downloadable-language suite: 14 passed

The suite serves the real built client/host modules, renders the captured `settings.section` outside the stock viewer, uses real Edge/Tesseract/IndexedDB/Clipboard/download behavior, and uses the pinned German model fixture behind a deterministic CDN-emulating transport.

1. Plugin-owned management section renders outside the stock viewer; stock viewer keeps exactly three zoom controls and zero management nodes. Fresh status has English/Chinese active, German/Japanese not installed, automatic-activation checkbox checked, English label/hint visible, and **0** upstream requests on Settings/status open.
2. A simulated preference-save HTTP 500 is shown as a normal management `role="alert"`; the checkbox remains at the host value and host state stays enabled.
3. Upstream failure shows Download failed + Retry, leaves no install, and keeps active `eng+chi_sim`.
4. Slow Retry shows determinate progress; Cancel aborts, cleans temp/pack, returns to Not installed, and does not activate anything.
5. Corrupt same-size bytes fail SHA-256 and never activate. A normal manual Retry atomically installs real `deu.traineddata.gz` (**1,333,102 bytes**, SHA-256 `306c4280d0cbed46fbff727486bd43b92730181bae80f56941a091f363bdf28b`) and, with default enabled, automatically activates it: host persisted `active:["eng","chi_sim","deu"]` and `activateAfterDownload:true`; UI German active checkbox checked and row shows Installed/Active. The client diagnostics observed the active-set change, reran the visible displayed image under `eng+chi_sim+deu` with the same controller lifetime, wrote a distinct cache key/fingerprint, and the model route served 200 byte-exact while rejecting encoded traversal 404.
6. Unchecking the option persists `activateAfterDownload:false` while active remains `eng+chi_sim+deu`; German stays checked/active.
7. Renderer reload (fresh document in same context) restores the unchecked option and active German from host status.
8. After removing German and downloading it again with the option unchecked, the row reaches Installed but active remains `eng+chi_sim`; UI German active checkbox is unchecked, diagnostics show no active-set transition, and state persists both packs/active/flag correctly.
9. Re-enabling the option after that install persists `true` but active remains `eng+chi_sim`; installed-but-inactive German is not retroactively activated.
10. With upstream set offline, manual activation checks still yield `eng`, then `eng+deu` (German + English recognition including `Gerät`), then `deu`; upstream request count stays 5; combined and German-only cache keys/fingerprints differ.
11. Native mouse drag + Ctrl+C over the German overlay copies `"Deutsch"`, equal to normalized native selection.
12. Revisiting `eng+deu` then `deu` hits each set's own cache entry: `recognitionsStarted` does not increase while cache hits increase. The same image has at least four distinct keys for `eng+chi_sim`, `eng`, `eng+deu`, and `deu`, each with its own language/model fingerprint.
13. Fresh browser context + empty IndexedDB + upstream offline + persisted active `deu`: cold recognition succeeds once (`recognitionsStarted=1`, `cacheHits=0`), no upstream request, and the entry matches the earlier deu cache identity.
14. Final Remove deletes the pack directory, makes the deu model route 404, removes deu from active, restores `eng+chi_sim`, keeps the now-enabled preference, shows Download again, and leaves exactly three stock viewer controls with no plugin management nodes in the viewer.

Final local evidence: `test-results/e2e/summary.json`, `test-results/e2e-languages/summary.json`, and screenshots under `evidence/browser-stock/` and `evidence/browser-languages/`.

## 2. Real computer-use acceptance (actual DSH Desktop window)

The acceptance journey used the real **DeepSeek Harness.exe** desktop application (version 0.3.0-rc.4), not the browser harness or DOM injection. CUA first checked its capabilities (`platform: windows`, accessibility/screen recording available, `systemInput: true`, session unlocked), then read the isolated window's accessibility tree and screenshots and drove the controls with window-directed UIA invoke/toggle actions.

### Disposable real-app setup

- Test root: `test-results/cua-v0.4.2/` with `DSH_HOME=test-results/cua-v0.4.2/dsh-home` and Electron `--user-data-dir=test-results/cua-v0.4.2/electron-user-data`. This keeps the active `~/.dsh/profiles/desktop` and its language cache untouched. The existing `.credentials.yaml` was copied only into the disposable home to complete its local onboarding; its contents were not inspected or recorded.
- The real DSH app initialized its own disposable desktop profile. The packed local v0.4.2 tarball was installed into that profile with `dsh plugin --profile desktop add <release-worktree>/dist/dsh-image-text-select-0.4.2.tgz`; installed package metadata reported **0.4.2**. The app was started and, for the persistence leg, fully closed and restarted against the same disposable home/user-data. No DSH core file or active profile was edited.
- Observed evidence is under `evidence/cua-v0.4.2/`: screenshots `01-settings-default-checked.webp` through `07-persisted-after-full-app-restart.webp`, state snapshots `state-01-fresh.json` through `state-05-after-full-app-restart.json`, model file measurements `german-file.json` / `french-file.json`, and `installed-package.json`.

### What was actually observed

1. **Fresh Settings surface:** opened Account menu → Settings → OCR Languages in the real window. The plugin-owned section showed **After download**, checkbox **Activate language packs after download.** visibly **checked**, the English hint “Newly downloaded languages are added to the active OCR languages automatically. Uncheck to download and install only.”, and active English + Simplified Chinese. German and French were Not installed. Persisted fresh state was `installed:{}`, `active:["eng","chi_sim"]`, `activateAfterDownload:true`.
2. **Default auto-activation:** clicked the **Download** button in the German row only (never the German active-language checkbox). After the real pinned HTTPS download completed, the row read **German / Deutsch / Active / Installed / Remove**, and the **Active OCR languages** list showed German checked and marked **Active** alongside still-checked English and Chinese. Persisted state was `installed.deu` (1,333,102 bytes; SHA-256 `306c4280d0cbed46fbff727486bd43b92730181bae80f56941a091f363bdf28b`) with `active:["eng","chi_sim","deu"]` and `activateAfterDownload:true`.
3. **Opt-out behavior:** toggled the new checkbox off. The UI immediately showed it unchecked while German stayed checked/active. Persisted state became `activateAfterDownload:false`, active unchanged `["eng","chi_sim","deu"]`.
4. **Disabled download:** with the option unchecked, clicked **Download** in the French row. After completion the French row showed **Installed / Remove** without an Active badge; the Active OCR languages list included an **unchecked** French checkbox, while English, Chinese, and German remained checked. Persisted state had both `installed.deu` and `installed.fra` (707,406 bytes; SHA-256 `d611139672b3752c7097e671e4a1d9209dfd37f2aeb081ef6487fba3351e9255`), `active:["eng","chi_sim","deu"]`, and `activateAfterDownload:false`. Closing and reopening Settings showed the same unchecked option and inactive French.
5. **Full app restart:** closed the disposable DSH Desktop instance and relaunched it against the same disposable home/user-data. Reopening Settings → OCR Languages again showed the checkbox **unchecked**, English/Chinese/German checked and Active, French unchecked, French persisted as Installed (not active). The on-disk state after restart was unchanged from step 4.

The real CUA journey verified the management surface, real catalog downloads, default automatic activation, opt-out install-only behavior, and persistence across Settings reopen and full app restart. OCR rerun, worker-set transitions, cache isolation, and native copy after automatic activation are covered by the real-Edge automated suite above rather than claimed from the Desktop settings journey. The disposable test home/user-data, including the copied credentials, is removed after verification; only screenshots/JSON evidence remains.

## 3. Final package and packaging checks

`npm run pack:local` rebuilds `lib/`, runs the 52-check unit suite, and packs `dist/dsh-image-text-select-0.4.2.tgz` plus `dist/tarball-manifest.json` and `dist/SHA256SUMS.txt`. The tarball has 23 files: `package.json` at 0.4.2, maintained docs, `cordis.patch.yml`, five host modules + `lib/client.js`, build manifests, the bundled Tesseract runtime, and only bundled `eng`/`chi_sim` models. `scripts/pack.mjs` rejects missing required files and development-only paths (`src/`, `test/`, `scripts/`, `vendor/`, `docs/`, `evidence/`, `node_modules/`, `.scratch/`, `test-results/`, `.git/`, source maps, env files, `dist/`). The final tarball hash, file manifest, and installed package metadata are recorded in the local delivery evidence.

The final tarball was reinstalled into the disposable real DSH Desktop profile and the real computer-use checks above were repeated against that installed final build. The active user profile and existing cache were not modified.

## 4. Residual limits

- Real computer-use coverage exercised German and French downloads through the real pinned CDN. The other eight downloadable catalog entries were catalog/validation tested and share the same downloader, commit, route, and runtime path, but were not each downloaded during CUA.
- The real Desktop CUA journey verified management and persistence; full OCR behavior after automatic activation is verified in the real-Edge suite against the built client and host responders. It was not separately screenshotted inside an image preview of the isolated Desktop window.
- The active `~/.dsh/profiles/desktop` installation used by the running assistant session was deliberately left at v0.4.0/original host process to avoid interrupting the session. Final acceptance used a real DSH Desktop window with an isolated disposable profile/home, which is the profile referred to in this verification.
- First-time pack download requires the pinned CDN; installed-pack recognition and manual changes are local/offline. Existing v0.3 normalized-result cache entries age out under the existing 64-entry cap as recorded in earlier releases.
