import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeOcrLine,
  normalizeCopiedText,
  shouldInsertSpace,
  copyTextToClipboard,
} from "../../src/client/copy.js";

test("CJK OCR segmentation spaces are removed, including punctuation", () => {
  assert.equal(normalizeOcrLine("你 好 世 界"), "你好世界");
  assert.equal(normalizeOcrLine("图 片 文字 选择"), "图片文字选择");
  assert.equal(normalizeOcrLine("文 本 。"), "文本。");
  assert.equal(normalizeOcrLine("开启 “选择 文字 ”， 然后"), "开启“选择文字”，然后");
  assert.equal(normalizeOcrLine("  Ctrl+C   复制  "), "Ctrl+C 复制");
});

test("English and mixed spacing is deterministic and conservative", () => {
  assert.equal(normalizeOcrLine("  Hello   world  "), "Hello world");
  assert.equal(normalizeOcrLine("Hello 世界"), "Hello 世界");
  assert.equal(normalizeOcrLine("Hello世界"), "Hello世界");
  assert.equal(normalizeOcrLine("DeepSeek Harness 支持本地 OCR 识别。"), "DeepSeek Harness 支持本地 OCR 识别。");
  assert.equal(normalizeOcrLine("Press Ctrl+C to copy."), "Press Ctrl+C to copy.");
});

test("multi-line copy keeps line breaks, trims outer whitespace, never autocorrects", () => {
  const raw = "  你 好 世 界  \r\n\r\n  Hello   world  \n\n\n  value=42;  \n";
  assert.equal(normalizeCopiedText(raw), "你好世界\n\nHello world\n\nvalue=42;");
  assert.equal(normalizeCopiedText("   \n\t\n"), "");
});

test("line breaks across adjacent selected OCR lines are preserved", () => {
  const selected = "Offline OCR turns\npixels into text.  \nA second line.";
  assert.equal(normalizeCopiedText(selected), "Offline OCR turns\npixels into text.\nA second line.");
});

test("shouldInsertSpace distinguishes Latin words, CJK tokens, and tight mixed boundaries", () => {
  const latinA = { text: "Hello", bbox: [0, 0, 50, 20] };
  const latinB = { text: "world", bbox: [60, 0, 110, 20] };
  assert.equal(shouldInsertSpace(latinA, latinB), true);
  assert.equal(shouldInsertSpace({ text: "你", bbox: [0, 0, 20, 20] }, { text: "好", bbox: [21, 0, 41, 20] }), false);
  assert.equal(shouldInsertSpace({ text: "Hello", bbox: [0, 0, 50, 20] }, { text: "世界", bbox: [51, 0, 91, 20] }), false);
  assert.equal(shouldInsertSpace({ text: "Hello", bbox: [0, 0, 50, 20] }, { text: "世界", bbox: [62, 0, 102, 20] }), true);
  assert.equal(shouldInsertSpace({ text: "Hello", bbox: [0, 0, 50, 20] }, { text: ".", bbox: [51, 0, 55, 20] }), false);
  assert.equal(shouldInsertSpace({ text: "(", bbox: [0, 0, 8, 20] }, { text: "hello", bbox: [9, 0, 50, 20] }), false);
  assert.equal(shouldInsertSpace({ text: "https:", bbox: [0, 0, 50, 20] }, { text: "/example", bbox: [51, 0, 100, 20] }), false);
});

test("copy-all text helper uses normalized result text unchanged", async () => {
  const chunks = [];
  const nav = { clipboard: { writeText: async (text) => chunks.push(text) } };
  const ok = await copyTextToClipboard("你好世界\nHello world", undefined, nav);
  assert.equal(ok, true);
  assert.deepEqual(chunks, ["你好世界\nHello world"]);
});

test("clipboard fallback uses a temporary textarea and execCommand when Clipboard API fails", async () => {
  const events = [];
  const area = {
    value: "",
    style: {},
    attrs: {},
    setAttribute(name, value) { this.attrs[name] = value; },
    focus() { events.push("focus"); },
    select() { events.push("select:" + this.value); },
    setSelectionRange() { events.push("range"); },
    remove() { events.push("remove"); },
  };
  const doc = {
    body: { appendChild: (node) => events.push("append:" + node.attrs["aria-hidden"]) },
    createElement: (tag) => { assert.equal(tag, "textarea"); return area; },
    execCommand: (command) => { events.push("exec:" + command); return true; },
  };
  const nav = { clipboard: { writeText: async () => { throw new Error("denied"); } } };
  const ok = await copyTextToClipboard("copy me", doc, nav);
  assert.equal(ok, true);
  assert.equal(area.value, "copy me");
  assert.deepEqual(events, ["append:true", "focus", "select:copy me", "range", "exec:copy", "remove"]);
});

test("clipboard helper reports failure without throwing", async () => {
  const nav = { clipboard: { writeText: async () => { throw new Error("denied"); } } };
  assert.equal(await copyTextToClipboard("x", null, nav), false);
  assert.equal(await copyTextToClipboard("", undefined, nav), false);
});
