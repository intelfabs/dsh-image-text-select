/**
 * Host half of dsh-image-text-select.
 *
 * Serves only the plugin's own immutable OCR runtime files through the
 * authenticated DSH WebServer. Image pixels never pass through this route;
 * OCR runs entirely in the browser.
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { ASSET_ROUTE, ASSET_FILES } from "./asset-manifest.js";

export const name = "dsh-image-text-select";
export const inject = ["webServer"];
export { ASSET_ROUTE };

const DEFAULT_ASSET_ROOT = new URL("../assets/", import.meta.url);
const CACHE_CONTROL = "public, max-age=0, must-revalidate";

function baseHeaders(etag) {
  return {
    ETag: etag,
    "Cache-Control": CACHE_CONTROL,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
}

function etagMatches(header, etag) {
  if (typeof header !== "string" || header === "") return false;
  return header.split(",").some((raw) => {
    let candidate = raw.trim();
    if (candidate === "*") return true;
    if (candidate.startsWith("W/")) candidate = candidate.slice(2);
    return candidate === etag;
  });
}

/**
 * Pure Fetch-API responder, exported for unit/integration tests.
 *
 * @param {Request} request
 * @param {{files?: Record<string,object>, assetRoot?: URL}} [options]
 * @returns {Promise<Response>|Response}
 */
export async function assetResponse(request, options = {}) {
  const files = options.files ?? ASSET_FILES;
  const assetRoot = options.assetRoot ?? DEFAULT_ASSET_ROOT;
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  let url;
  try {
    url = new URL(request.url, "http://plugin.invalid");
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!url.pathname.startsWith(ASSET_ROUTE)) return new Response(null, { status: 404 });
  let relative;
  try {
    relative = decodeURIComponent(url.pathname.slice(ASSET_ROUTE.length));
  } catch {
    return new Response(null, { status: 404 });
  }
  if (
    relative === "" ||
    relative.startsWith("/") ||
    relative.includes("\\") ||
    relative.includes("\0") ||
    relative.split("/").some((segment) => segment === ".." || segment === "." || segment === "")
  ) {
    return new Response(null, { status: 404 });
  }
  // The manifest's own keys are the complete allow-list. No client-supplied
  // path is ever joined to a filesystem root.
  if (!Object.prototype.hasOwnProperty.call(files, relative)) {
    return new Response(null, { status: 404 });
  }
  const entry = files[relative];
  const etag = entry.etag ?? `"${entry.sha256}"`;
  const common = baseHeaders(etag);
  const inm = request.headers.get("if-none-match");
  if (etagMatches(inm, etag)) {
    return new Response(null, { status: 304, headers: common });
  }
  const base = {
    ...common,
    "Content-Type": entry.type,
  };
  if (request.method === "HEAD") {
    return new Response(null, { status: 200, headers: { ...base, "Content-Length": String(entry.bytes) } });
  }
  let bytes;
  try {
    // Runtime assets are small (largest is ~3.9 MB): reading the exact
    // allow-listed bundle into memory gives Node a simple, reliably terminated
    // response body for both the real WebServer and local test transports.
    bytes = await readFile(fileURLToPath(new URL(entry.file ?? relative, assetRoot)));
  } catch {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  return new Response(bytes, {
    status: 200,
    headers: { ...base, "Content-Length": String(bytes.length) },
  });
}

/** Register the read-only, authenticated, exact-allow-list asset route. */
export function apply(ctx) {
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: "prefix",
        // WebServer prefix paths have no trailing slash; ASSET_ROUTE keeps one
        // so the responder can match an exact directory boundary.
        path: ASSET_ROUTE.slice(0, -1),
        auth: "required",
        resource: (request) => assetResponse(request),
      }),
    "dsh-image-text-select: local OCR assets",
  );
}
