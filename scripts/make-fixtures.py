#!/usr/bin/env python3
"""Generate deterministic, private-content-free OCR fixtures for dsh-image-text-select."""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Iterable

from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "test" / "fixtures"
OUT.mkdir(parents=True, exist_ok=True)
FONT_DIR = Path(r"C:\Windows\Fonts")
LATIN = FONT_DIR / "segoeui.ttf"
LATIN_BOLD = FONT_DIR / "segoeuib.ttf"
CJK = FONT_DIR / "msyh.ttc"
MONO = FONT_DIR / "consola.ttf"
JAPANESE = FONT_DIR / "YuGothM.ttc"
KOREAN = FONT_DIR / "malgun.ttf"

MANIFEST: list[dict] = []


def font(path: Path, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(path), size=size)


def write_text(name: str, image: Image.Image, lines: list[str], **meta) -> None:
    path = OUT / name
    image.save(path, **meta.pop("save", {}))
    transcript = "\n".join(lines) + "\n"
    (OUT / (name + ".txt")).write_text(transcript, encoding="utf-8")
    entry = {
        "name": name,
        "kind": "text",
        "width": image.width,
        "height": image.height,
        "expected": transcript.strip(),
    }
    for k, v in meta.items():
        if k != "transcript":
            entry[k] = v
    if "transcript" in meta:
        entry["expected"] = meta["transcript"].strip()
    MANIFEST.append(entry)
    print(f"wrote {name}: {image.width}x{image.height}, {len(lines)} lines")


def draw_lines(image: Image.Image, lines: Iterable[str], fnt: ImageFont.FreeTypeFont, xy=(48, 46), fill=(24, 28, 36), gap=1.35) -> None:
    draw = ImageDraw.Draw(image)
    y = xy[1]
    for line in lines:
        draw.text((xy[0], y), line, font=fnt, fill=fill)
        box = fnt.getbbox(line)
        height = box[3] - box[1]
        y += int(height * gap)
    return None


# 1. English paragraph at a compact UI size.
en_lines = [
    "Offline OCR turns pixels into text.",
    "Select a word, drag across a sentence, or copy everything.",
    "The image and its text stay on this device.",
    "Small labels and numbered lists are supported too.",
]
im = Image.new("RGB", (1040, 300), "#fffdf8")
draw_lines(im, en_lines, font(LATIN, 24), fill="#18202c")
write_text("en_paragraph.png", im, en_lines)

# 2. Simplified Chinese paragraph.
zh_lines = [
    "离线识别，保护隐私。",
    "把图片里的文字变成可选择的文本。",
    "用鼠标拖动即可高亮并复制。",
    "图片和识别结果都留在本机。",
]
im = Image.new("RGB", (1040, 310), "#fbfcff")
draw_lines(im, zh_lines, font(CJK, 28), fill="#131a24")
write_text("zh_paragraph.png", im, zh_lines)

# 3. Mixed Chinese, English, numbers and product names.
mixed_lines = [
    "DeepSeek Harness 支持本地 OCR 识别。",
    "Tesseract.js 版本 7.0 在浏览器中运行。",
    "选择 PNG、JPEG、WebP 或 BMP 图片。",
    "Copy all 可以一次复制全部文字。",
]
im = Image.new("RGB", (1160, 340), "#ffffff")
draw_lines(im, mixed_lines, font(CJK, 31), fill="#111827")
write_text("mixed_zh_en.png", im, mixed_lines)

# 4. Light text on a dark background.
dark_lines = [
    "Dark screenshots still work.",
    "Light text on a dark panel is recognized locally.",
    "Selection highlights stay visible in both themes.",
]
im = Image.new("RGB", (980, 250), "#12161f")
draw_lines(im, dark_lines, font(LATIN, 28), fill="#eef3ff")
write_text("dark_mode.png", im, dark_lines)

# 5. Simple 3x3 table with mixed scripts.
rows = [
    ["File", "English", "中文"],
    ["screen.png", "Local OCR", "本地识别"],
    ["notes.jpg", "Copy all", "全部复制"],
    ["photo.webp", "Select text", "选择文字"],
]
im = Image.new("RGB", (860, 360), "#ffffff")
draw = ImageDraw.Draw(im)
fnt = font(CJK, 28)
x_edges = [40, 300, 580, 820]
y_edges = [36, 112, 184, 256, 324]
for x in x_edges:
    draw.line((x, y_edges[0], x, y_edges[-1]), fill="#344054", width=2)
for y in y_edges:
    draw.line((x_edges[0], y, x_edges[-1], y), fill="#344054", width=2)
for r, row in enumerate(rows):
    for c, value in enumerate(row):
        draw.text((x_edges[c] + 18, y_edges[r] + 18), value, font=fnt, fill="#101828")
table_lines = ["  ".join(row) for row in rows]
write_text("simple_table.png", im, table_lines)

# 6. Monospace code-like text (best effort punctuation).
code_lines = [
    'function greet(name) {',
    '  return "Hello, " + name;',
    '}',
    'const result = greet("world");',
]
im = Image.new("RGB", (900, 290), "#f7f8fa")
draw_lines(im, code_lines, font(MONO, 30), xy=(44, 40), fill="#101828", gap=1.3)
write_text("code_label.png", im, code_lines, best_effort=True)

# 7. Tall phone screenshot.
im = Image.new("RGB", (1080, 2400), "#f5f7fb")
draw = ImageDraw.Draw(im)
draw.rectangle((0, 0, 1080, 310), fill="#162a52")
draw.text((60, 80), "Local notes", font=font(LATIN_BOLD, 64), fill="#ffffff")
draw.text((60, 170), "Everything stays on your phone.", font=font(LATIN, 38), fill="#d8e4ff")
phone_lines = ["Local notes", "Everything stays on your phone."]
blocks = [
    ("Morning checklist", "Review the receipt and confirm the total."),
    ("Travel plan", "Train leaves at 09:30 from platform four."),
    ("Study list", "Read chapter five and summarize key ideas."),
    ("Shopping", "Two apples, one loaf of bread, and green tea."),
]
y = 390
for title, body in blocks:
    draw.rounded_rectangle((48, y, 1032, y + 390), radius=32, fill="#ffffff", outline="#d5dce8", width=3)
    draw.text((96, y + 52), title, font=font(LATIN_BOLD, 46), fill="#101828")
    # Wrap body into two roughly even lines at a readable size.
    words = body.split()
    half = math.ceil(len(words) / 2)
    part1 = " ".join(words[:half])
    part2 = " ".join(words[half:])
    draw.text((96, y + 145), part1, font=font(LATIN, 39), fill="#344054")
    draw.text((96, y + 215), part2, font=font(LATIN, 39), fill="#344054")
    phone_lines.extend([title, part1, part2])
    y += 460
write_text("phone_tall.png", im, phone_lines)

# 8. Deliberately tiny text to observe degradation.
tiny_lines = ["Tiny text is difficult to recognize.", "This fixture records real degradation.", "Small glyphs may be misread."]
im = Image.new("RGB", (560, 100), "#ffffff")
draw_lines(im, tiny_lines, font(LATIN, 13), xy=(20, 14), fill="#111111", gap=1.35)
write_text("tiny_text.png", im, tiny_lines, best_effort=True)

# 9. No glyphs at all: gradient plus colored shapes.
im = Image.new("RGB", (720, 420), "#ffffff")
pix = im.load()
for yy in range(im.height):
    for xx in range(im.width):
        t = xx / max(1, im.width - 1)
        s = yy / max(1, im.height - 1)
        pix[xx, yy] = (int(32 + 160 * t), int(95 + 100 * s), int(210 - 120 * t))
draw = ImageDraw.Draw(im)
draw.ellipse((70, 70, 250, 250), fill="#ffb703")
draw.rectangle((390, 70, 640, 180), fill="#06d6a0")
draw.polygon([(170, 340), (290, 240), (390, 340)], fill="#ef476f")
write_text("no_text.png", im, [], kind="no_text", expected="", save={"optimize": True})

# 10. RGBA image with transparent background and opaque text.
ch_lines = ["Transparent background", "Opaque text stays readable."]
im = Image.new("RGBA", (820, 230), (0, 0, 0, 0))
draw_lines(im, ch_lines, font(LATIN, 34), xy=(44, 52), fill=(15, 23, 42, 255))
write_text("transparent.png", im, ch_lines)

# 11. JPEG with EXIF Orientation=6. Stored pixels are rotated CCW so the
# browser's orientation handling displays them upright (640x340); the
# stored raster is 340x640 before EXIF is applied.
up_lines = ["EXIF orientation", "Display this upright", "Rotate then recognize"]
upright = Image.new("RGB", (640, 340), "#ffffff")
draw_lines(upright, up_lines, font(LATIN, 34), xy=(36, 70), fill="#101828")
stored = upright.transpose(Image.Transpose.ROTATE_90)
exif = Image.Exif()
exif[0x0112] = 6
exif[0x010E] = "orientation-six-upright-display"
stored.save(OUT / "exif_rotated.jpg", exif=exif, quality=95, subsampling=0)
(OUT / "exif_rotated.jpg.txt").write_text("\n".join(up_lines) + "\n", encoding="utf-8")
MANIFEST.append({
    "name": "exif_rotated.jpg", "kind": "text", "width": upright.width, "height": upright.height,
    "storedWidth": stored.width, "storedHeight": stored.height, "exifOrientation": 6,
    "expected": "\n".join(up_lines),
})
print(f"wrote exif_rotated.jpg: stored {stored.width}x{stored.height}, displayed {upright.width}x{upright.height} (EXIF 6)")

# 12. Wide image above MAX_OCR_DIM (3400 -> 2800 long edge).
wide_lines = ["Wide image scaled for OCR", "Boxes map back to original pixels", "Right edge 0123456789"]
im = Image.new("RGB", (3400, 820), "#f8fafc")
draw_lines(im, wide_lines, font(LATIN_BOLD, 76), xy=(130, 210), fill="#10203c", gap=1.45)
write_text("wide_large.png", im, wide_lines)

# 13. Slightly tilted scan: accuracy/alignment degradation is documented.
scan_lines = ["Slight rotation is best effort.", "Clear upright text is the primary target."]
base = Image.new("RGB", (900, 260), "#ffffff")
draw_lines(base, scan_lines, font(LATIN, 32), xy=(36, 76), fill="#20242c")
tilted = base.rotate(4, resample=Image.Resampling.BICUBIC, expand=True, fillcolor="#ffffff")
write_text("rotated_scan.png", tilted, scan_lines, best_effort=True)

# 14. Other claimed raster formats.
for fmt, ext in [("WEBP", "webp"), ("BMP", "bmp")]:
    lines = [f"{fmt} image", "Recognized locally in the browser."]
    im = Image.new("RGB", (820, 220), "#ffffff")
    draw_lines(im, lines, font(LATIN, 34), xy=(44, 52), fill="#182230")
    write_text(f"{fmt.lower()}_sample.{ext}", im, lines)

# Large, highly legible demo image for real-sidebar acceptance evidence and screenshots.
demo_lines = [
    "Image Text Select",
    "Offline OCR turns the pixels in this sidebar preview into real text.",
    "Turn on Select text, then drag across a sentence with the mouse.",
    "Press Ctrl+C to copy the selected words, or use Copy all.",
    "Images and recognized text stay on this device.",
]
im = Image.new("RGB", (1180, 520), "#ffffff")
draw = ImageDraw.Draw(im)
draw.rectangle((0, 0, 1180, 132), fill="#0f172a")
draw.text((52, 38), demo_lines[0], font=font(LATIN_BOLD, 54), fill="#ffffff")
draw_lines(im, demo_lines[1:], font(LATIN, 34), xy=(52, 178), fill="#111827", gap=1.65)
write_text("demo_screenshot.png", im, demo_lines)

# Chinese and mixed demos for sidebar acceptance and screenshots.
demo_zh_lines = [
    "图片文字选择",
    "把图片里的文字变成可选择的文本。",
    "开启“选择文字”，然后用鼠标拖动选中一段话。",
    "按 Ctrl+C 复制选中的文字，或者点击复制全部按钮。",
    "图片和识别结果都留在本机，不会上传到云端",
]
im = Image.new("RGB", (1380, 520), "#ffffff")
draw = ImageDraw.Draw(im)
draw.rectangle((0, 0, 1380, 132), fill="#164e63")
draw.text((52, 34), demo_zh_lines[0], font=font(CJK, 58), fill="#ffffff")
draw_lines(im, demo_zh_lines[1:], font(CJK, 36), xy=(52, 176), fill="#10212b", gap=1.64)
write_text("demo_chinese.png", im, demo_zh_lines)

demo_mixed_lines = [
    "DeepSeek Harness + Local OCR",
    "在右侧边栏中选中图片文字，然后按 Ctrl+C 复制。",
    "Tesseract.js 7.0 在 Web Worker 中运行，支持 eng 和 chi_sim 两种语言。",
    "Try Copy all 可以复制全部识别结果，图片不会离开浏览器。",
]
im = Image.new("RGB", (1560, 390), "#ffffff")
draw = ImageDraw.Draw(im)
draw_lines(im, demo_mixed_lines, font(CJK, 40), xy=(52, 48), fill="#101a2c", gap=1.82)
write_text("demo_mixed.png", im, demo_mixed_lines)

# German + English fixture for the opt-in deu language-pack workflow.
german_lines = [
    "Deutsch wird jetzt lokal erkannt.",
    "Sprachpakete werden nur bei Bedarf geladen.",
    "English text still works together with German.",
    "Bilder und Texte bleiben auf diesem Gerät.",
]
im = Image.new("RGB", (1080, 310), "#ffffff")
draw_lines(im, german_lines, font(LATIN, 34), xy=(48, 42), fill="#111827", gap=1.6)
write_text("german_paragraph.png", im, german_lines)

# Japanese, Korean, and Russian fixtures for local script detection and
# missing-language offer/download/activate flows.
japanese_lines = [
    "日本語のテキストをローカルで認識します。",
    "必要な言語パックだけをダウンロードできます。",
    "画像と認識結果はこの端末から出ません。",
    "英語と中国語のテキストも同時に使えます。",
    "設定画面からいつでも言語を追加できます。",
]
im = Image.new("RGB", (1240, 380), "#ffffff")
draw_lines(im, japanese_lines, font(JAPANESE, 38), xy=(48, 38), fill="#111827", gap=1.55)
write_text("japanese_paragraph.png", im, japanese_lines)

korean_lines = [
    "한국어 텍스트를 로컬에서 인식합니다.",
    "필요한 언어 팩만 다운로드할 수 있습니다.",
    "이미지와 인식 결과는 이 기기에 남습니다.",
    "영어와 중국어 텍스트도 함께 사용할 수 있습니다.",
    "설정 화면에서 언제든지 언어를 추가할 수 있습니다.",
]
im = Image.new("RGB", (1240, 380), "#ffffff")
draw_lines(im, korean_lines, font(KOREAN, 38), xy=(48, 38), fill="#111827", gap=1.55)
write_text("korean_paragraph.png", im, korean_lines)

russian_lines = [
    "Русский текст распознаётся локально.",
    "Языковые пакеты загружаются только по запросу.",
    "Изображения и текст остаются на этом устройстве.",
    "Английский и китайский работают вместе с русским.",
    "Язык можно добавить в настройках в любой момент.",
]
im = Image.new("RGB", (1240, 380), "#ffffff")
draw_lines(im, russian_lines, font(LATIN, 38), xy=(48, 38), fill="#111827", gap=1.55)
write_text("russian_paragraph.png", im, russian_lines)

# Ensure the generated manifest is stable and human-readable.
MANIFEST.sort(key=lambda row: row["name"])
(OUT / "manifest.json").write_text(json.dumps({
    "generator": "scripts/make-fixtures.py",
    "pillow": Image.__version__ if hasattr(Image, "__version__") else "installed",
    "fixtures": MANIFEST,
}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"wrote manifest.json: {len(MANIFEST)} fixtures")
