#!/usr/bin/env node
/** Build a self-contained local tarball after verifying the runtime and unit tests. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);
const pkg = JSON.parse(readFileSync("package.json", "utf8"));

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", shell: process.platform === "win32", ...options });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed with exit ${result.status}`);
}

run("npm", ["run", "build"]);
run("node", ["--test", "test/unit/*.test.mjs"]);

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
const packed = spawnSync("npm", ["pack", "--pack-destination", "dist", "--json"], {
  encoding: "utf8",
  shell: process.platform === "win32",
});
if (packed.status !== 0) {
  process.stderr.write(packed.stderr ?? "");
  process.stdout.write(packed.stdout ?? "");
  throw new Error(`npm pack failed with exit ${packed.status}`);
}
const [details] = JSON.parse(packed.stdout);
const tarball = path.join("dist", details.filename);
if (!existsSync(tarball)) throw new Error(`Tarball missing: ${tarball}`);
const files = details.files.map((entry) => entry.path).sort();
const required = [
  "package.json",
  "cordis.patch.yml",
  "README.md",
  "CHANGELOG.md",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
  "VERIFY.md",
  "lib/index.js",
  "lib/client.js",
  "lib/asset-manifest.js",
  "lib/catalog.js",
  "lib/language-pack-manager.js",
  "lib/language-routes.js",
  "assets/runtime-manifest.json",
  "assets/runtime/worker.min.js",
  "assets/runtime/tesseract-core-relaxedsimd-lstm.wasm.js",
  "assets/runtime/tesseract-core-simd-lstm.wasm.js",
  "assets/runtime/tesseract-core-lstm.wasm.js",
  "assets/runtime/tesseract-core-relaxedsimd.wasm.js",
  "assets/runtime/tesseract-core-simd.wasm.js",
  "assets/runtime/tesseract-core.wasm.js",
  "assets/lang/eng.traineddata.gz",
  "assets/lang/chi_sim.traineddata.gz",
  "assets/lang/osd.traineddata.gz",
];
for (const pathRequired of required) {
  if (!files.includes(pathRequired)) throw new Error(`Tarball missing required file: ${pathRequired}`);
}
const forbidden = files.filter((file) => /^(src|test|scripts|vendor|docs|evidence|node_modules|\.scratch|test-results|\.git)\//.test(file) || /\.map$/.test(file) || /\.env/.test(file));
if (forbidden.length > 0) throw new Error(`Tarball contains development-only files: ${forbidden.join(", ")}`);
if (files.some((file) => file.startsWith("dist/") || file.startsWith(".git"))) throw new Error("Tarball is not clean.");
const bytes = readFileSync(tarball);
const sha256 = createHash("sha256").update(bytes).digest("hex");
const manifest = {
  package: `${pkg.name}@${pkg.version}`,
  tarball: details.filename,
  bytes: bytes.length,
  unpackedBytes: details.unpackedSize,
  shasum: details.shasum,
  integrity: details.integrity,
  sha256,
  files,
};
writeFileSync(path.join("dist", "tarball-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
writeFileSync(path.join("dist", "SHA256SUMS.txt"), `${sha256}  ${details.filename}\n`);
console.log(`Packed ${tarball} (${bytes.length} bytes, ${files.length} files)`);
console.log(`SHA-256 ${sha256}`);
console.log(files.map((file) => `  ${file}`).join("\n"));
