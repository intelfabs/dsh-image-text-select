/**
 * Authenticated HTTP surfaces for language-pack management and model bytes.
 *
 * The management routes accept only fixed actions and catalog language codes.
 * The model responder serves only `<catalog-code>.traineddata.gz` for bundled
 * languages or a currently installed, checksum-verified catalog pack. No
 * request path is joined to a filesystem path.
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  LANGUAGE_API_ROUTE,
  LANGUAGE_MODEL_ROUTE,
  getLanguageEntry,
  languageFileName,
  validateLanguageCatalog,
} from "./catalog.js";
import { LanguagePackError, readJsonBody } from "./language-pack-manager.js";

const STATUS_BY_CODE = {
  UNKNOWN_LANGUAGE: 404,
  NOT_FOUND: 404,
  INVALID_JSON: 400,
  INVALID_REQUEST: 400,
  INVALID_SETTING: 400,
  INVALID_LANGUAGE_SET: 400,
  BUNDLED_LANGUAGE: 400,
  BODY_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  ORIGIN_MISMATCH: 403,
  ALREADY_BUNDLED: 409,
  NOT_INSTALLED: 409,
  DOWNLOAD_IN_PROGRESS: 409,
  AUTO_DOWNLOAD_DISABLED: 409,
  OFFER_DECLINED: 409,
  DISPOSED: 503,
  STORAGE_ERROR: 500,
  INVALID_CATALOG: 500,
};

function jsonResponse(res, status, payload, { head = false, extraHeaders = {} } = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(body.length),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    ...extraHeaders,
  });
  res.end(head ? undefined : body);
}

function errorResponse(res, status, code, message, options = {}) {
  jsonResponse(res, status, { error: { code, message } }, options);
}

function errorStatus(error) {
  return STATUS_BY_CODE[error?.code] ?? 500;
}

function publicResponseError(error) {
  if (error instanceof LanguagePackError) {
    const status = errorStatus(error);
    const code = status === 500 && !["STORAGE_ERROR", "INVALID_CATALOG", "UNSAFE_CACHE_DIR"].includes(error.code)
      ? "INTERNAL_ERROR"
      : error.code;
    const message = code === "INTERNAL_ERROR"
      ? "The language pack request failed."
      : error.message;
    return { status, code, message };
  }
  return { status: 500, code: "INTERNAL_ERROR", message: "The language pack request failed." };
}

function sameOrigin(request) {
  const origin = request.headers?.origin;
  if (typeof origin !== "string" || origin === "") return true;
  const host = request.headers?.host;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Create a WebServer handler for the authenticated language management API.
 * Supported actions:
 *   GET  status
 *   POST download {code}
 *   POST cancel   {code}
 *   POST remove   {code}
 *   POST active   {languages: string[]}
 *   POST preferences {activateAfterDownload?: boolean,
 *                     offerMissingLanguagePacks?: boolean,
 *                     autoDownloadDetected?: boolean}
 *   POST decline  {code}
 */
export function createLanguageApiHandler(manager) {
  return async function languageApiHandler(request, response) {
    try {
      const method = String(request.method ?? "GET").toUpperCase();
      let pathname;
      try {
        pathname = new URL(request.url ?? "/", "http://plugin.invalid").pathname;
      } catch {
        errorResponse(response, 400, "INVALID_REQUEST", "Invalid request URL.");
        return;
      }
      if (!pathname.startsWith(LANGUAGE_API_ROUTE)) {
        errorResponse(response, 404, "NOT_FOUND", "Unknown language-pack endpoint.");
        return;
      }
      const action = pathname.slice(LANGUAGE_API_ROUTE.length);

      if (action === "status") {
        if (method !== "GET" && method !== "HEAD") {
          errorResponse(response, 405, "METHOD_NOT_ALLOWED", "Use GET for language-pack status.", {
            extraHeaders: { Allow: "GET, HEAD" },
          });
          return;
        }
        const status = await manager.getStatus();
        jsonResponse(response, 200, status, { head: method === "HEAD" });
        return;
      }

      if (!["download", "cancel", "remove", "active", "preferences", "decline"].includes(action)) {
        errorResponse(response, 404, "NOT_FOUND", "Unknown language-pack endpoint.");
        return;
      }
      if (method !== "POST") {
        errorResponse(response, 405, "METHOD_NOT_ALLOWED", "Use POST for this language-pack action.", {
          extraHeaders: { Allow: "POST" },
        });
        return;
      }
      if (!sameOrigin(request)) {
        errorResponse(response, 403, "ORIGIN_MISMATCH", "Cross-origin language-pack changes are not allowed.");
        return;
      }
      const contentType = String(request.headers?.["content-type"] ?? "").split(";")[0].trim().toLowerCase();
      if (contentType !== "application/json") {
        errorResponse(response, 415, "UNSUPPORTED_MEDIA_TYPE", "Use application/json for language-pack actions.");
        return;
      }
      const body = await readJsonBody(request);

      if (action === "active") {
        const status = await manager.setActive(body.languages);
        jsonResponse(response, 200, status);
        return;
      }
      if (action === "preferences") {
        const status = await manager.setPreferences(body);
        jsonResponse(response, 200, status);
        return;
      }

      const code = body.code;
      if (typeof code !== "string" || code === "") {
        throw new LanguagePackError("INVALID_REQUEST", "A catalog language code is required.");
      }
      if (action === "download") {
        const options = Object.prototype.hasOwnProperty.call(body, "intent")
          ? { intent: body.intent }
          : {};
        const result = await manager.startDownload(code, options);
        jsonResponse(response, result.statusCode, result.status);
      } else if (action === "cancel") {
        const status = await manager.cancelDownload(code);
        jsonResponse(response, 200, status);
      } else if (action === "decline") {
        const status = await manager.declineLanguageOffer(code);
        jsonResponse(response, 200, status);
      } else {
        const status = await manager.remove(code);
        jsonResponse(response, 200, status);
      }
    } catch (error) {
      const failure = publicResponseError(error);
      if (!response.headersSent) {
        errorResponse(response, failure.status, failure.code, failure.message);
      } else if (!response.writableEnded) {
        response.end();
      }
    }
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
 * Pure Fetch-API responder for OCR model bytes. Bundled models come from the
 * build asset root; downloadable models come from verified cache files.
 */
export async function languageModelResponse(request, options = {}) {
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  let url;
  try {
    url = new URL(request.url, "http://plugin.invalid");
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!url.pathname.startsWith(LANGUAGE_MODEL_ROUTE)) return new Response(null, { status: 404 });
  let relative;
  try {
    relative = decodeURIComponent(url.pathname.slice(LANGUAGE_MODEL_ROUTE.length));
  } catch {
    return new Response(null, { status: 404 });
  }
  const match = /^([a-z][a-z0-9_]{1,31})\.traineddata\.gz$/.exec(relative);
  if (!match) return new Response(null, { status: 404 });
  const code = match[1];
  const catalog = validateLanguageCatalog(options.catalog ?? undefined).entries;
  const entry = getLanguageEntry(code, catalog);
  if (!entry) return new Response(null, { status: 404 });

  let bytes;
  try {
    if (entry.bundled) {
      const assetRoot = options.assetRoot;
      if (!assetRoot) return new Response(null, { status: 404 });
      bytes = await readFile(fileURLToPath(new URL(`lang/${languageFileName(entry.code)}`, assetRoot)));
    } else {
      const installed = await options.manager?.readInstalledModel(entry.code);
      if (!installed) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
      bytes = installed.bytes;
    }
  } catch {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (!bytes || bytes.length !== entry.bytes) return new Response(null, { status: 404 });

  const etag = `"${entry.sha256.slice(0, 32)}"`;
  const common = {
    ETag: etag,
    "Cache-Control": "private, max-age=0, must-revalidate",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  if (etagMatches(request.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers: common });
  }
  const headers = {
    ...common,
    "Content-Type": "application/gzip",
    "Content-Length": String(bytes.length),
  };
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(bytes, { status: 200, headers });
}
