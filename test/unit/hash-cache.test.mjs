import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { sha256Hex, hashBytes } from "../../src/client/hash.js";
import { ResultCache, buildCacheKey } from "../../src/client/cache.js";
import { isValidNormalizedResult } from "../../src/client/normalize-result.js";

test("pure-JS SHA-256 matches Node crypto across vectors and binary lengths", async () => {
  const vectors = [
    new Uint8Array([]),
    new TextEncoder().encode("abc"),
    new TextEncoder().encode("The quick brown fox jumps over the lazy dog"),
    new TextEncoder().encode("图片文字选择"),
    new Uint8Array(55).fill(0x61),
    new Uint8Array(56).fill(0x62),
    new Uint8Array(64).fill(0),
    randomBytes(9999),
    randomBytes(65537),
  ];
  for (const bytes of vectors) {
    const expected = createHash("sha256").update(bytes).digest("hex");
    assert.equal(sha256Hex(bytes), expected);
    assert.equal(await hashBytes(bytes), expected);
  }
  assert.equal(
    sha256Hex(new Uint8Array([])),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  );
});

test("pure hash fallback works when Web Crypto subtle is unavailable", async () => {
  const original = globalThis.crypto;
  try {
    Object.defineProperty(globalThis, "crypto", { value: {}, configurable: true, writable: true });
    const bytes = new TextEncoder().encode("phone over plain LAN HTTP");
    assert.equal(await hashBytes(bytes), createHash("sha256").update(bytes).digest("hex"));
  } finally {
    Object.defineProperty(globalThis, "crypto", { value: original, configurable: true, writable: true });
  }
});

test("cache key changes when any OCR-relevant input changes", () => {
  const base = {
    hash: "abc123",
    schemaVersion: 1,
    engine: "tesseract.js",
    engineVersion: "7.0.0",
    languages: ["eng", "chi_sim"],
    preprocessVersion: "white-canvas-png-v1",
    maxOcrDim: 2800,
    configVersion: "oem1-psm3-v1",
  };
  const key = buildCacheKey(base);
  const variations = [
    { ...base, hash: "def456" },
    { ...base, schemaVersion: 2 },
    { ...base, engine: "other" },
    { ...base, engineVersion: "7.0.1" },
    { ...base, languages: ["eng"] },
    { ...base, languages: ["eng", "chi_sim", "jpn"] },
    { ...base, preprocessVersion: "white-canvas-png-v2" },
    { ...base, maxOcrDim: 2400 },
    { ...base, configVersion: "oem1-psm6-v1" },
  ];
  for (const variation of variations) assert.notEqual(buildCacheKey(variation), key);
  assert.equal(buildCacheKey({ ...base, languages: "eng+chi_sim" }), key);
});

function sampleResult(hash = "abc123") {
  return {
    schemaVersion: 1,
    engine: "tesseract.js",
    engineVersion: "7.0.0",
    languages: ["eng"],
    source: { hash, mime: "image/png", width: 10, height: 10 },
    ocrInput: { width: 10, height: 10, scaleX: 1, scaleY: 1 },
    confidence: 90,
    lines: [{ id: "l0", text: "Hi", bbox: [0, 0, 10, 10], tokenIds: ["t0"] }],
    tokens: [{ id: "t0", lineId: "l0", order: 0, text: "Hi", bbox: [0, 0, 10, 10], confidence: 90, spaceBefore: false }],
    text: "Hi",
  };
}

test("normalized result validator rejects malformed cache values", () => {
  assert.equal(isValidNormalizedResult(sampleResult()), true);
  assert.equal(isValidNormalizedResult(null), false);
  assert.equal(isValidNormalizedResult({ ...sampleResult(), schemaVersion: 99 }), false);
  assert.equal(isValidNormalizedResult({ ...sampleResult(), tokens: [{ id: "t0", text: "x", bbox: [0, 0, 1] }] }), false);
  assert.equal(isValidNormalizedResult({ ...sampleResult(), text: 42 }), false);
});

test("memory cache hits, validates content hash, and evicts oldest beyond limit", async () => {
  const cache = new ResultCache({ idbFactory: null, limit: 2, memory: new Map() });
  const a = sampleResult("aaa");
  const b = sampleResult("bbb");
  const c = sampleResult("ccc");
  assert.equal(await cache.put("k-a", a), false, "no IDB: memory-only put reports persistent false");
  assert.equal(await cache.get("k-a", "aaa"), a);
  assert.equal(await cache.get("k-a", "wrong-hash"), null);
  assert.equal(cache.memory.has("k-a"), false, "mismatched hash evicts unusable memory entry");
  await cache.put("k-a", a);
  await cache.put("k-b", b);
  await cache.get("k-a", "aaa"); // refresh LRU order
  await cache.put("k-c", c);
  assert.deepEqual([...cache.memory.keys()].sort(), ["k-a", "k-c"]);
  await cache.delete("k-a");
  assert.equal(await cache.get("k-a", "aaa"), null);
  await cache.clear();
  assert.equal(cache.memory.size, 0);
});
