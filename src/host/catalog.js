/**
 * Pinned Tesseract language catalog shared by the host downloader, browser
 * settings UI, OCR worker configuration, and cache identity.
 *
 * This module is data and pure functions only: no Node or browser globals.
 * Only entries in this built-in catalog can be requested, downloaded, served,
 * activated, or loaded by the OCR worker. Client requests carry language
 * codes, never URLs, filesystem paths, or model metadata.
 */

export const LANGUAGE_CATALOG_VERSION = 1;
export const LANGUAGE_PACKAGE_VERSION = "1.0.0";
export const MODEL_FLAVOR = "4.0.0_best_int";
export const MODEL_SOURCE_PREFIX = "https://cdn.jsdelivr.net/npm/";
export const MAX_LANGUAGE_PACK_BYTES = 16 * 1024 * 1024;
export const LANGUAGE_API_ROUTE = "/_dsh-image-text-select/languages/";
export const LANGUAGE_MODEL_ROUTE = "/_dsh-image-text-select/language-models/";
export const LANGUAGE_API_BASE_OVERRIDE_GLOBAL = "__DSH_IMAGE_TEXT_SELECT_LANGUAGE_API_BASE__";
export const LANGUAGE_MODEL_BASE_OVERRIDE_GLOBAL = "__DSH_IMAGE_TEXT_SELECT_LANGUAGE_MODEL_BASE__";

export const BUNDLED_LANGUAGE_CODES = Object.freeze(["eng", "chi_sim"]);
export const DEFAULT_ACTIVE_LANGUAGES = Object.freeze(["eng", "chi_sim"]);
export const DEFAULT_ACTIVATE_AFTER_DOWNLOAD = true;
export const DEFAULT_OFFER_MISSING_LANGUAGE_PACKS = true;
export const DEFAULT_AUTO_DOWNLOAD_DETECTED = false;
export const DOWNLOAD_INTENTS = Object.freeze(["manual", "offer", "auto"]);

const CATALOG_DATA = Object.freeze([
  {
    code: "eng",
    displayName: "English",
    nativeName: "English",
    modelVersion: MODEL_FLAVOR,
    sourcePackage: "@tesseract.js-data/eng",
    sourcePackageVersion: LANGUAGE_PACKAGE_VERSION,
    bytes: 2952873,
    sha256: "45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91",
    license: "MIT",
    bundled: true,
  },
  {
    code: "chi_sim",
    displayName: "Chinese (Simplified)",
    nativeName: "简体中文",
    modelVersion: MODEL_FLAVOR,
    sourcePackage: "@tesseract.js-data/chi_sim",
    sourcePackageVersion: LANGUAGE_PACKAGE_VERSION,
    bytes: 1718768,
    sha256: "b8a23f10c7de500891eb458a8adc9cc58ab7f242f08b7d149f5e9aea4ad5db7c",
    license: "MIT",
    bundled: true,
  },
  {
    code: "deu",
    displayName: "German",
    nativeName: "Deutsch",
    modelVersion: MODEL_FLAVOR,
    sourcePackage: "@tesseract.js-data/deu",
    sourcePackageVersion: LANGUAGE_PACKAGE_VERSION,
    bytes: 1333102,
    sha256: "306c4280d0cbed46fbff727486bd43b92730181bae80f56941a091f363bdf28b",
    license: "MIT",
    bundled: false,
  },
  {
    code: "fra",
    displayName: "French",
    nativeName: "Français",
    modelVersion: MODEL_FLAVOR,
    sourcePackage: "@tesseract.js-data/fra",
    sourcePackageVersion: LANGUAGE_PACKAGE_VERSION,
    bytes: 707406,
    sha256: "d611139672b3752c7097e671e4a1d9209dfd37f2aeb081ef6487fba3351e9255",
    license: "MIT",
    bundled: false,
  },
  {
    code: "spa",
    displayName: "Spanish",
    nativeName: "Español",
    modelVersion: MODEL_FLAVOR,
    sourcePackage: "@tesseract.js-data/spa",
    sourcePackageVersion: LANGUAGE_PACKAGE_VERSION,
    bytes: 2100190,
    sha256: "40be52f97b5d4eb7460073dc1f94cd546b27150333c0bf854ed7e7132db6bceb",
    license: "MIT",
    bundled: false,
  },
  {
    code: "ita",
    displayName: "Italian",
    nativeName: "Italiano",
    modelVersion: MODEL_FLAVOR,
    sourcePackage: "@tesseract.js-data/ita",
    sourcePackageVersion: LANGUAGE_PACKAGE_VERSION,
    bytes: 1660998,
    sha256: "f702fcfad297ce028ede3626d1467b67939f23ff23595f9badd54681cf25a4d3",
    license: "MIT",
    bundled: false,
  },
  {
    code: "por",
    displayName: "Portuguese",
    nativeName: "Português",
    modelVersion: MODEL_FLAVOR,
    sourcePackage: "@tesseract.js-data/por",
    sourcePackageVersion: LANGUAGE_PACKAGE_VERSION,
    bytes: 1392239,
    sha256: "dacebc1386ddaaf8389f81094236cca0d690897cde693d48cbdaa881c86e2b4c",
    license: "MIT",
    bundled: false,
  },
  {
    code: "jpn",
    displayName: "Japanese",
    nativeName: "日本語",
    modelVersion: MODEL_FLAVOR,
    sourcePackage: "@tesseract.js-data/jpn",
    sourcePackageVersion: LANGUAGE_PACKAGE_VERSION,
    bytes: 2030256,
    sha256: "2b63ebfbf1484de4a08ce53b29ef98a1c17658a93cbd38acb665d7d316d0be88",
    license: "MIT",
    bundled: false,
  },
  {
    code: "kor",
    displayName: "Korean",
    nativeName: "한국어",
    modelVersion: MODEL_FLAVOR,
    sourcePackage: "@tesseract.js-data/kor",
    sourcePackageVersion: LANGUAGE_PACKAGE_VERSION,
    bytes: 1572336,
    sha256: "78c21276ab14c9bb734d83be1055d9fe5469a4e7e977c51ad385be5737e61126",
    license: "MIT",
    bundled: false,
  },
  {
    code: "rus",
    displayName: "Russian",
    nativeName: "Русский",
    modelVersion: MODEL_FLAVOR,
    sourcePackage: "@tesseract.js-data/rus",
    sourcePackageVersion: LANGUAGE_PACKAGE_VERSION,
    bytes: 2679598,
    sha256: "f51f5edc992249ff9b70a227b22f242dfa47b2b1bbc7ae0ea74908640c101f6a",
    license: "MIT",
    bundled: false,
  },
  {
    code: "nld",
    displayName: "Dutch",
    nativeName: "Nederlands",
    modelVersion: MODEL_FLAVOR,
    sourcePackage: "@tesseract.js-data/nld",
    sourcePackageVersion: LANGUAGE_PACKAGE_VERSION,
    bytes: 3005696,
    sha256: "a2d904b6ddc4feb0d31ecfcd7361a554102e7aa2e278c54f4fc029e0d0815571",
    license: "MIT",
    bundled: false,
  },
  {
    code: "vie",
    displayName: "Vietnamese",
    nativeName: "Tiếng Việt",
    modelVersion: MODEL_FLAVOR,
    sourcePackage: "@tesseract.js-data/vie",
    sourcePackageVersion: LANGUAGE_PACKAGE_VERSION,
    bytes: 1423003,
    sha256: "2284f610f262a1b19ec8df9f196b9ff6ce38ddb4a66329e998941df4b8961c8d",
    license: "MIT",
    bundled: false,
  },
].map((entry) => Object.freeze(entry)));

export const LANGUAGE_CATALOG = CATALOG_DATA;

const CODE_PATTERN = /^[a-z][a-z0-9_]{1,31}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

export class LanguageCatalogError extends Error {
  constructor(message) {
    super(message);
    this.name = "LanguageCatalogError";
    this.code = "INVALID_CATALOG";
  }
}

/** The only URL form this plugin trusts for a language model. */
export function pinnedLanguageSourceUrl(code, packageVersion = LANGUAGE_PACKAGE_VERSION, modelVersion = MODEL_FLAVOR) {
  if (!CODE_PATTERN.test(String(code))) throw new LanguageCatalogError("Invalid language code.");
  return `${MODEL_SOURCE_PREFIX}@tesseract.js-data/${code}@${packageVersion}/${modelVersion}/${code}.traineddata.gz`;
}

/**
 * Validate a built-in/catalog object before any entry is trusted by the
 * downloader, route, or OCR runtime. Entries are deliberately strict: HTTPS,
 * one pinned CDN/package layout, a bounded positive size, and a SHA-256.
 *
 * @param {readonly object[]} catalog
 * @returns {{ok:true, entries:readonly object[]}}
 */
export function validateLanguageCatalog(catalog = LANGUAGE_CATALOG) {
  if (!Array.isArray(catalog) || catalog.length === 0) {
    throw new LanguageCatalogError("Language catalog must be a non-empty array.");
  }
  const seen = new Set();
  const entries = [];
  for (const original of catalog) {
    if (!original || typeof original !== "object" || Array.isArray(original)) {
      throw new LanguageCatalogError("Language catalog contains a non-object entry.");
    }
    const entry = { ...original };
    if (typeof entry.code !== "string" || !CODE_PATTERN.test(entry.code)) {
      throw new LanguageCatalogError("Language catalog contains an invalid language code.");
    }
    if (seen.has(entry.code)) {
      throw new LanguageCatalogError(`Duplicate language code: ${entry.code}`);
    }
    seen.add(entry.code);
    if (typeof entry.displayName !== "string" || entry.displayName.trim() === "") {
      throw new LanguageCatalogError(`Language ${entry.code} is missing a display name.`);
    }
    if (entry.modelVersion !== MODEL_FLAVOR) {
      throw new LanguageCatalogError(`Language ${entry.code} has an unsupported model version.`);
    }
    if (entry.sourcePackage !== `@tesseract.js-data/${entry.code}`) {
      throw new LanguageCatalogError(`Language ${entry.code} has an unexpected source package.`);
    }
    if (entry.sourcePackageVersion !== LANGUAGE_PACKAGE_VERSION) {
      throw new LanguageCatalogError(`Language ${entry.code} has an unexpected source package version.`);
    }
    const expectedUrl = pinnedLanguageSourceUrl(entry.code, entry.sourcePackageVersion, entry.modelVersion);
    if (entry.sourceUrl !== undefined && entry.sourceUrl !== expectedUrl) {
      throw new LanguageCatalogError(`Language ${entry.code} has an untrusted source URL.`);
    }
    if (!Number.isSafeInteger(entry.bytes) || entry.bytes <= 0 || entry.bytes > MAX_LANGUAGE_PACK_BYTES) {
      throw new LanguageCatalogError(`Language ${entry.code} has an invalid or oversized byte count.`);
    }
    if (typeof entry.sha256 !== "string" || !SHA256_PATTERN.test(entry.sha256)) {
      throw new LanguageCatalogError(`Language ${entry.code} is missing a pinned SHA-256.`);
    }
    if (entry.license !== "MIT") {
      throw new LanguageCatalogError(`Language ${entry.code} has an unexpected license.`);
    }
    if (typeof entry.bundled !== "boolean") {
      throw new LanguageCatalogError(`Language ${entry.code} is missing its bundled flag.`);
    }
    if (entry.bundled && !BUNDLED_LANGUAGE_CODES.includes(entry.code)) {
      throw new LanguageCatalogError(`Language ${entry.code} cannot be marked bundled.`);
    }
    entries.push(Object.freeze({
      ...entry,
      sourceUrl: expectedUrl,
      nativeName: typeof entry.nativeName === "string" ? entry.nativeName : entry.displayName,
    }));
  }
  for (const code of BUNDLED_LANGUAGE_CODES) {
    const entry = entries.find((candidate) => candidate.code === code);
    if (!entry?.bundled) throw new LanguageCatalogError(`Bundled language missing from catalog: ${code}`);
  }
  return { ok: true, entries: Object.freeze(entries) };
}

/** Look up a catalog entry by its validated code. */
export function getLanguageEntry(code, catalog = LANGUAGE_CATALOG) {
  if (typeof code !== "string" || !CODE_PATTERN.test(code)) return null;
  return catalog.find((entry) => entry.code === code) ?? null;
}

export function languageFileName(code) {
  return `${code}.traineddata.gz`;
}

/** Canonical active language descriptor used by OCR, settings, and cache keys. */
export function computeLanguageSet(catalog, activeLanguages = DEFAULT_ACTIVE_LANGUAGES) {
  const requested = new Set(Array.isArray(activeLanguages) ? activeLanguages : []);
  const entries = catalog.filter((entry) => requested.has(entry.code));
  const codes = entries.map((entry) => entry.code);
  const models = entries.map((entry) => ({
    code: entry.code,
    modelVersion: entry.modelVersion,
    sha256: entry.sha256,
    bytes: entry.bytes,
  }));
  return {
    codes,
    languageString: codes.join("+"),
    models,
    fingerprint: modelFingerprint(models),
  };
}

/** Stable model identity string embedded in the normalized-result cache key. */
export function modelFingerprint(models) {
  return (Array.isArray(models) ? models : [])
    .map((model) => `${model.code}@${model.modelVersion ?? "unknown"}#${model.sha256 ?? "unknown"}`)
    .join("+");
}

/**
 * Build an OCR controller descriptor when only language codes are supplied
 * (for example through the controller's test seam). Unknown codes get a
 * distinct unknown-model identity rather than silently inheriting defaults.
 */
export function languageSetFromCodes(languages, catalog = LANGUAGE_CATALOG) {
  const codes = Array.isArray(languages)
    ? languages.filter((code) => typeof code === "string" && code.length > 0)
    : String(languages ?? "").split("+").filter((code) => code.length > 0);
  const models = codes.map((code) => {
    const entry = getLanguageEntry(code, catalog);
    return {
      code,
      modelVersion: entry?.modelVersion ?? "unknown",
      sha256: entry?.sha256 ?? "unknown",
      ...(entry?.bytes ? { bytes: entry.bytes } : {}),
    };
  });
  return {
    codes,
    languageString: codes.join("+"),
    models,
    fingerprint: modelFingerprint(models),
  };
}

export function resolveLanguageApiBase(locationLike = globalThis.location, documentLike = globalThis.document, globalLike = globalThis) {
  const override = globalLike?.[LANGUAGE_API_BASE_OVERRIDE_GLOBAL];
  if (typeof override === "string" && override.length > 0) {
    return override.endsWith("/") ? override : override + "/";
  }
  const base = documentLike?.baseURI || locationLike?.href || "http://127.0.0.1/";
  return new URL(LANGUAGE_API_ROUTE, base).href;
}
