/** Decode/draw the already-displayed image into a bounded, opaque OCR input. */
import { computeOcrSize } from "./geometry.js";
import { MAX_OCR_DIM, MAX_SOURCE_PIXELS } from "./constants.js";

export class PreparationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "PreparationError";
    this.code = code;
  }
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new PreparationError("PREP_FAILED", "The OCR input could not be encoded."));
      }, "image/png");
    } catch (error) {
      reject(new PreparationError("PREP_FAILED", error?.message || "The OCR input could not be encoded."));
    }
  });
}

/**
 * Draw an HTMLImageElement (already decoded and EXIF-oriented by the browser)
 * onto a white, opaque canvas. Only downscales when the longest edge exceeds
 * maxDim. Returns the PNG Blob plus exact OCR→original coordinate factors.
 */
export async function prepareOcrInput(image, options = {}) {
  const maxDim = options.maxDim ?? MAX_OCR_DIM;
  const maxSourcePixels = options.maxSourcePixels ?? MAX_SOURCE_PIXELS;
  const doc = options.document ?? globalThis.document;
  const originalWidth = Number(image?.naturalWidth || image?.width || 0);
  const originalHeight = Number(image?.naturalHeight || image?.height || 0);
  if (!(originalWidth > 0) || !(originalHeight > 0)) {
    throw new PreparationError("PREP_FAILED", "The image is not decoded yet.");
  }
  if (originalWidth * originalHeight > maxSourcePixels) {
    throw new PreparationError(
      "TOO_LARGE",
      `The image is larger than the ${Math.round(maxSourcePixels / 1_000_000)} megapixel OCR safety limit.`,
    );
  }
  let size;
  try {
    size = computeOcrSize(originalWidth, originalHeight, maxDim);
  } catch (error) {
    throw new PreparationError("PREP_FAILED", error?.message || "Invalid image dimensions.");
  }
  const canvas = doc.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  let blob;
  try {
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("2D canvas is unavailable.");
    // Transparent PNGs get white behind their glyphs; opaque images are
    // unaffected. This also gives Tesseract a predictable light background.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size.width, size.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, size.width, size.height);
    blob = await canvasToPngBlob(canvas);
  } catch (error) {
    if (error instanceof PreparationError) throw error;
    throw new PreparationError("PREP_FAILED", error?.message || "The image could not be prepared for OCR.");
  } finally {
    // Drop the backing store promptly, especially on mobile Safari.
    canvas.width = 0;
    canvas.height = 0;
  }
  return {
    blob,
    originalWidth,
    originalHeight,
    ocrWidth: size.width,
    ocrHeight: size.height,
    scaleX: originalWidth / size.width,
    scaleY: originalHeight / size.height,
    downscaled: size.downscaled,
  };
}
