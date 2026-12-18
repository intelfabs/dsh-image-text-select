/** File/resource address helpers (forked from the MIT image preview baseline). */
import { MEDIA_TYPES } from "./constants.js";

export function fileNameOf(value) {
  const raw = String(value === undefined || value === null ? "" : value);
  const withoutSuffix = raw.split("?")[0].split("#")[0];
  const normalized = withoutSuffix.replaceAll("\\", "/");
  const segment = normalized.slice(normalized.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function extensionOf(value) {
  const name = fileNameOf(value).toLowerCase();
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1);
}

export function mediaTypeOf(value) {
  return MEDIA_TYPES[extensionOf(value)];
}
