#!/usr/bin/env node
/** Deterministic build: host entry, client ModuleLoader bundle, OCR runtime assets and allow-list manifest. */
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LANGUAGE_CATALOG, LANGUAGE_CATALOG_VERSION, validateLanguageCatalog } from "../src/host/catalog.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);
const pkg = JSON.parse(await readFile("package.json", "utf8"));
const corePkg = JSON.parse(await readFile("node_modules/tesseract.js-core/package.json", "utf8"));
const tessPkg = JSON.parse(await readFile("node_modules/tesseract.js/package.json", "utf8"));
const osdPkg = JSON.parse(await readFile("node_modules/@tesseract.js-data/osd/package.json", "utf8"));
if (pkg.devDependencies["tesseract.js"] !== tessPkg.version || pkg.devDependencies["tesseract.js-core"] !== corePkg.version) {
  throw new Error(`Pinned Tesseract versions drifted: package=${pkg.devDependencies["tesseract.js"]}/${pkg.devDependencies["tesseract.js-core"]}, installed=${tessPkg.version}/${corePkg.version}`);
}
if (pkg.devDependencies["@tesseract.js-data/osd"] !== "1.0.0" || osdPkg.version !== "1.0.0") {
  throw new Error(`Pinned OSD data drifted: declared=${pkg.devDependencies["@tesseract.js-data/osd"]}, installed=${osdPkg.version}`);
}
const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const catalog = validateLanguageCatalog(LANGUAGE_CATALOG).entries;

await rm("lib", { recursive: true, force: true });
await rm("assets/runtime", { recursive: true, force: true });
await rm("assets/lang", { recursive: true, force: true });
await mkdir("lib", { recursive: true });
await mkdir("assets/runtime", { recursive: true });
await mkdir("assets/lang", { recursive: true });

const assetDefs = [
  {
    file: "runtime/worker.min.js",
    source: "node_modules/tesseract.js/dist/worker.min.js",
    type: "text/javascript; charset=utf-8",
    packageName: "tesseract.js",
    version: tessPkg.version,
    license: "Apache-2.0",
  },
  {
    file: "runtime/tesseract-core-relaxedsimd-lstm.wasm.js",
    source: "node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js",
    type: "text/javascript; charset=utf-8",
    packageName: "tesseract.js-core",
    version: corePkg.version,
    license: "Apache-2.0",
  },
  {
    file: "runtime/tesseract-core-simd-lstm.wasm.js",
    source: "node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js",
    type: "text/javascript; charset=utf-8",
    packageName: "tesseract.js-core",
    version: corePkg.version,
    license: "Apache-2.0",
  },
  {
    file: "runtime/tesseract-core-lstm.wasm.js",
    source: "node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js",
    type: "text/javascript; charset=utf-8",
    packageName: "tesseract.js-core",
    version: corePkg.version,
    license: "Apache-2.0",
  },
  {
    file: "runtime/tesseract-core-relaxedsimd.wasm.js",
    source: "node_modules/tesseract.js-core/tesseract-core-relaxedsimd.wasm.js",
    type: "text/javascript; charset=utf-8",
    packageName: "tesseract.js-core",
    version: corePkg.version,
    license: "Apache-2.0",
  },
  {
    file: "runtime/tesseract-core-simd.wasm.js",
    source: "node_modules/tesseract.js-core/tesseract-core-simd.wasm.js",
    type: "text/javascript; charset=utf-8",
    packageName: "tesseract.js-core",
    version: corePkg.version,
    license: "Apache-2.0",
  },
  {
    file: "runtime/tesseract-core.wasm.js",
    source: "node_modules/tesseract.js-core/tesseract-core.wasm.js",
    type: "text/javascript; charset=utf-8",
    packageName: "tesseract.js-core",
    version: corePkg.version,
    license: "Apache-2.0",
  },
  {
    file: "lang/eng.traineddata.gz",
    source: "node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
    type: "application/gzip",
    packageName: "@tesseract.js-data/eng",
    version: "1.0.0",
    license: "MIT",
  },
  {
    file: "lang/chi_sim.traineddata.gz",
    source: "node_modules/@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz",
    type: "application/gzip",
    packageName: "@tesseract.js-data/chi_sim",
    version: "1.0.0",
    license: "MIT",
  },
  {
    file: "lang/osd.traineddata.gz",
    source: "node_modules/@tesseract.js-data/osd/4.0.0_best_int/osd.traineddata.gz",
    type: "application/gzip",
    packageName: "@tesseract.js-data/osd",
    version: "1.0.0",
    license: "MIT",
  },
];

/** @type {Record<string, {file:string,type:string,bytes:number,sha256:string,etag:string,package:string,version:string,license:string}>} */
const files = {};
for (const def of assetDefs) {
  const bytes = await readFile(def.source);
  const dest = path.join("assets", def.file);
  await copyFile(def.source, dest);
  const copy = await readFile(dest);
  if (sha256(copy) !== sha256(bytes)) throw new Error(`Asset copy verification failed for ${def.file}`);
  const hash = sha256(bytes);
  files[def.file] = {
    file: def.file,
    type: def.type,
    bytes: bytes.length,
    sha256: hash,
    etag: `"${hash.slice(0, 32)}"`,
    package: `${def.packageName}@${def.version}`,
    version: def.version,
    license: def.license,
  };
}
for (const entry of catalog) {
  const file = `lang/${entry.code}.traineddata.gz`;
  const bundledFile = files[file];
  if (entry.bundled) {
    if (!bundledFile) throw new Error(`Bundled language ${entry.code} is missing from assets.`);
    if (bundledFile.bytes !== entry.bytes || bundledFile.sha256 !== entry.sha256) {
      throw new Error(`Bundled language ${entry.code} does not match the pinned catalog.`);
    }
  } else if (bundledFile || assetDefs.some((def) => def.file === file)) {
    throw new Error(`Downloadable language ${entry.code} must not be bundled in the package.`);
  }
}

const runtimeInfo = {
  schema: 1,
  plugin: `${pkg.name}@${pkg.version}`,
  engine: `tesseract.js@${tessPkg.version}`,
  core: `tesseract.js-core@${corePkg.version}`,
  languages: ["eng", "chi_sim"],
  osd: {
    language: "osd",
    file: "lang/osd.traineddata.gz",
    package: "@tesseract.js-data/osd@1.0.0",
    version: "1.0.0",
    bytes: files["lang/osd.traineddata.gz"].bytes,
    sha256: files["lang/osd.traineddata.gz"].sha256,
  },
  catalogVersion: LANGUAGE_CATALOG_VERSION,
  downloadableLanguages: catalog.filter((entry) => !entry.bundled).map((entry) => entry.code),
  modelFlavor: "4.0.0_best_int",
  files,
};
await writeFile("assets/runtime-manifest.json", JSON.stringify(runtimeInfo, null, 2) + "\n");
await writeFile(
  "lib/asset-manifest.js",
  [
    "// Generated by scripts/build.mjs. Do not edit by hand.",
    'export const ASSET_ROUTE = "/_dsh-image-text-select/assets/";',
    `export const ASSET_FILES = Object.freeze(${JSON.stringify(files, null, 2)});`,
    "",
  ].join("\n"),
);
for (const hostFile of ["index.js", "catalog.js", "language-pack-manager.js", "language-routes.js"]) {
  await copyFile(`src/host/${hostFile}`, `lib/${hostFile}`);
}

// Bundle our ESM/JSX source and Tesseract's browser client into one classic
// script wrapped in the DSH ModuleLoader registration format. React and DSH's
// shared Toast primitive remain host-provided platform modules.
const clientBuild = await build({
  entryPoints: ["src/client/index.js"],
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: ["es2020"],
  external: ["react", "@deepseek-ai/dsh-client-ui-primitives/client"],
  write: false,
  loader: { ".js": "jsx", ".jsx": "jsx" },
  jsx: "transform",
  legalComments: "none",
  logLevel: "silent",
  define: { "process.env.NODE_ENV": '"production"' },
});
if (clientBuild.errors.length > 0) throw new Error(clientBuild.errors.map(String).join("\n"));
const clientCode = clientBuild.outputFiles[0].text;
const wrappedClient = [
  `/* ${pkg.name} ${pkg.version} — invisible OCR layer for the stock DSH image viewer; see THIRD_PARTY_NOTICES.md */`,
  "window.__ModuleLoader__.load({",
  '  id: "dsh-image-text-select",',
  "  factory: (require) => {",
  "    var module = { exports: {} };",
  "    var exports = module.exports;",
  clientCode,
  "    return module.exports;",
  "  },",
  "});",
  "",
].join("\n");
await writeFile("lib/client.js", wrappedClient);

const clientHash = sha256(Buffer.from(wrappedClient));
const clientRequires = [...new Set([...wrappedClient.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]))].sort();
const buildInfo = {
  plugin: `${pkg.name}@${pkg.version}`,
  clientSha256: clientHash,
  clientBytes: Buffer.byteLength(wrappedClient),
  clientRequires,
  runtime: runtimeInfo,
};
await writeFile("assets/build-info.json", JSON.stringify(buildInfo, null, 2) + "\n");
console.log(`Built ${pkg.name}@${pkg.version}`);
console.log(`  lib/index.js + lib/client.js (${Buffer.byteLength(wrappedClient)} bytes, requires: ${clientRequires.join(", ")})`);
console.log(`  client sha256 ${clientHash}`);
for (const [file, entry] of Object.entries(files)) {
  console.log(`  ${file}: ${entry.bytes} bytes sha256=${entry.sha256}`);
}
