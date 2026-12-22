import { config } from "dotenv";
config();

import { existsSync, readdirSync } from "fs";
import path from "path";
import type { FitEnum, Sharp } from "sharp";
import sharp from "sharp";
import { DEFAULT_CACHE_TTL_SECONDS, getCache, setCache } from "./cache-client";
import { MAX_AGE_1_YEAR, MAX_AGE_10_MINUTES, MAX_AGE_4_HOURS } from "./cache-control-helper";
import type { Request, Response } from "express";
import { fetchBufferWithTimeout, parseSafeRemoteUrl } from "./async-timeout";
import { sanitizeLogValue } from "./admin-auth";

const blacklistedDomains = ["shibawallet.pro"];
const IMAGE_FETCH_TIMEOUT_MS = 8000;
const FIT_VALUES = new Set<string>(["contain", "cover", "fill", "inside", "outside"]);
const FORMAT_VALUES = new Set<string>(["webp", "png"]);

export const MAX_RESIZE_DIMENSION = 1024;
export const MAX_INPUT_PIXELS = 4096 * 4096;
export const MAX_ANIMATED_PAGES = 60;
export const MAX_CACHED_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_DIRECTORY_INDEX_ENTRIES = 64;
export const ALLOWED_RASTER_FORMATS = new Set<string>(["png", "jpeg", "webp", "gif"]);

const SHARP_INPUT_OPTIONS = { limitInputPixels: MAX_INPUT_PIXELS };
const SHARP_GIF_OPTIONS = { animated: true, limitInputPixels: MAX_INPUT_PIXELS, pages: MAX_ANIMATED_PAGES };

const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;
const NUMERIC_CHAIN_ID_PATTERN = /^(0|[1-9]\d*)$/;
const SAFE_SEGMENT_CHARS = /^[A-Za-z0-9 ._+\-()[\]!&'%ƒ]+$/;
const ENCODED_TRAVERSAL_PATTERN = /%(?:2e|2f|5c|00)/i;

export class InvalidResizeParamsError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "InvalidResizeParamsError";
  }
}

export const ASSETS_ROOT_MAP: { [key: string]: `assets/${string}` | undefined } = {
  "agg_icons": "assets/agg_icons",
  "chains": "assets/chains",
  "crypto-cards": "assets/crypto-cards",
  "directory": "assets/directory",
  "exchanges": "assets/exchanges",
  "extension": "assets/extension",
  "liquidations": "assets/liquidations",
  "memes": "assets/memes",
  "misc": "assets/misc",
  "pegged": "assets/pegged",
  "protocols": "assets/protocols",
  "pre-ipo": "assets/pre-ipo",
  "rwa": "assets/rwa",
  "stocks": "assets/stocks",
};

const ASSETS_BASE_DIR = path.resolve("assets");
const EQUITY_ASSETS_ROOT = path.join("assets/equities", "US");
const EQUITY_FLAGS_ROOT = path.join("assets/equities", "flags");
const TOKEN_ASSETS_ROOT = "assets/tokens";
const EQUITY_LOGO_ALIASES: Record<string, string> = {
  "US:CON": "CONCENTRA",
};

const buildAllowedAssetRoots = (): Map<string, string> => {
  const roots = new Map<string, string>();
  const register = (relativeDir: string) => {
    const resolved = path.resolve(relativeDir);
    if (resolved.startsWith(ASSETS_BASE_DIR + path.sep) && existsSync(resolved)) {
      roots.set(resolved, resolved);
    }
  };

  for (const dir of Object.values(ASSETS_ROOT_MAP)) {
    if (dir) register(dir);
  }
  register(EQUITY_ASSETS_ROOT);
  register(EQUITY_FLAGS_ROOT);
  register(TOKEN_ASSETS_ROOT);
  register(path.join(TOKEN_ASSETS_ROOT, "gecko"));

  const resolvedTokensRoot = path.resolve(TOKEN_ASSETS_ROOT);
  if (resolvedTokensRoot.startsWith(ASSETS_BASE_DIR + path.sep) && existsSync(resolvedTokensRoot)) {
    for (const entry of readdirSync(resolvedTokensRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && NUMERIC_CHAIN_ID_PATTERN.test(entry.name)) {
        register(path.join(TOKEN_ASSETS_ROOT, entry.name));
      }
    }
  }

  return roots;
};

const ALLOWED_ASSET_ROOTS = buildAllowedAssetRoots();

// Bounded in-memory index mapping canonical allowlisted `assetsRoot -> { root, stems, files }`.
// Only server-enumerated directories inside `assets/` are ever indexed; misses are never cached.
type AssetDirectoryIndex = { root: string; stems: Map<string, string>; files: Set<string> };
const assetDirectoryIndex = new Map<string, AssetDirectoryIndex>();
const imageFormatCache = new WeakMap<Sharp, string>();

const getAssetDirectoryIndex = (assetsRoot: string): AssetDirectoryIndex | null => {
  const canonicalRoot = ALLOWED_ASSET_ROOTS.get(path.resolve(assetsRoot));
  if (!canonicalRoot || !canonicalRoot.startsWith(ASSETS_BASE_DIR + path.sep)) {
    return null;
  }
  const cached = assetDirectoryIndex.get(canonicalRoot);
  if (cached !== undefined) {
    // Refresh LRU order
    assetDirectoryIndex.delete(canonicalRoot);
    assetDirectoryIndex.set(canonicalRoot, cached);
    return cached;
  }

  const stems = new Map<string, string>();
  const files = new Set<string>();
  for (const file of readdirSync(canonicalRoot)) {
    const resolvedFile = path.resolve(canonicalRoot, file);
    if (!resolvedFile.startsWith(canonicalRoot + path.sep)) continue;
    files.add(file);
    const dotIndex = file.lastIndexOf(".");
    const stem = (dotIndex > 0 ? file.slice(0, dotIndex) : file).toLowerCase();
    stems.set(stem, resolvedFile);
  }

  if (assetDirectoryIndex.size >= MAX_DIRECTORY_INDEX_ENTRIES) {
    const oldestKey = assetDirectoryIndex.keys().next().value;
    if (oldestKey !== undefined) {
      assetDirectoryIndex.delete(oldestKey);
    }
  }

  const entry: AssetDirectoryIndex = { root: canonicalRoot, stems, files };
  assetDirectoryIndex.set(canonicalRoot, entry);
  return entry;
};

export const getAssetDirectoryIndexSize = (): number => assetDirectoryIndex.size;

export const isSafePathSegment = (value: string): boolean => {
  if (typeof value !== "string" || value.length === 0 || value.length > 256) return false;
  if (value === "." || value === ".." || value.includes("..")) return false;
  if (/[\\/\x00-\x1f\x7f]/.test(value)) return false;
  if (ENCODED_TRAVERSAL_PATTERN.test(value)) return false;
  return SAFE_SEGMENT_CHARS.test(value);
};

export const hasLocalAsset = (src: string, assetsRoot: string): boolean => {
  if (!isSafePathSegment(src)) return false;
  const index = getAssetDirectoryIndex(assetsRoot);
  if (!index) return false;
  const normalized = src.toLowerCase();
  return index.stems.has(normalized) || index.files.has(src);
};

export interface ResizeParams {
  width: number | undefined;
  height: number | undefined;
  fit: keyof FitEnum;
  format: "webp" | "png";
}

const parseDimension = (value: string | null): number | undefined => {
  if (value === null || value === "") return undefined;
  if (!POSITIVE_INT_PATTERN.test(value)) {
    throw new InvalidResizeParamsError("Resize dimension must be a positive integer");
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_RESIZE_DIMENSION) {
    throw new InvalidResizeParamsError(`Resize dimension must be between 1 and ${MAX_RESIZE_DIMENSION}`);
  }
  return parsed;
};

const parseResizeParams = (searchParams: URLSearchParams): ResizeParams => {
  const width = parseDimension(searchParams.get("w"));
  const height = parseDimension(searchParams.get("h"));

  let fit: keyof FitEnum = sharp.fit.contain;
  const fitParam = searchParams.get("fit");
  if (fitParam && FIT_VALUES.has(fitParam)) {
    fit = fitParam as keyof FitEnum;
  }

  const formatParam = searchParams.get("format");
  const format: "webp" | "png" =
    formatParam && FORMAT_VALUES.has(formatParam) ? (formatParam as "webp" | "png") : "webp";

  return { width, height, fit, format };
};

const assertValidResizeParams = (params: ResizeParams): void => {
  for (const dim of [params.width, params.height]) {
    if (dim !== undefined && (!Number.isInteger(dim) || dim < 1 || dim > MAX_RESIZE_DIMENSION)) {
      throw new InvalidResizeParamsError(`Resize dimension must be between 1 and ${MAX_RESIZE_DIMENSION}`);
    }
  }
};

export function extractParams(req: Request): ResizeParams {
  const searchParams = new URL(req.originalUrl, "http://localhost").searchParams;
  return parseResizeParams(searchParams);
}

export const resizeImageBuffer = async (params: ResizeParams, buffer: Buffer) => {
  assertValidResizeParams(params);
  const { width, height, fit, format } = params;
  const isGIF = buffer.subarray(0, 3).toString("ascii") === "GIF";
  const sharpTransforms = isGIF
    ? sharp(buffer, SHARP_GIF_OPTIONS)
        .resize({
          width,
          height,
          fit,
          withoutEnlargement: true,
        })
        .gif({ dither: 0 })
    : format === "png"
    ? sharp(buffer, SHARP_INPUT_OPTIONS)
        .resize({
          width,
          height,
          fit,
          withoutEnlargement: true,
        })
        .png({ compressionLevel: 6 })
    : sharp(buffer, SHARP_INPUT_OPTIONS)
        .resize({
          width,
          height,
          fit,
          withoutEnlargement: true,
        })
        .webp({ quality: 90, effort: 4 });

  const payload = await sharpTransforms.toBuffer();
  return {
    contentType: isGIF ? "image/gif" : format === "png" ? "image/png" : "image/webp",
    payload,
  };
};

export const resizeImage = async (params: ResizeParams, image: Sharp, knownFormat?: string) => {
  assertValidResizeParams(params);
  const { width, height, fit, format } = params;
  const isGIF = (knownFormat ?? imageFormatCache.get(image) ?? (await image.metadata()).format) === "gif";
  const sharpTransforms = isGIF
    ? sharp(await image.toBuffer(), SHARP_GIF_OPTIONS)
        .resize({
          width,
          height,
          fit,
          withoutEnlargement: true,
        })
        .gif({ dither: 0 })
    : format === "png"
    ? image
        .resize({
          width,
          height,
          fit,
          withoutEnlargement: true,
        })
        .png({ compressionLevel: 6 })
    : image
        .resize({
          width,
          height,
          fit,
          withoutEnlargement: true,
        })
        .webp({ quality: 90, effort: 4 });

  const payload = await sharpTransforms.toBuffer();
  return {
    contentType: isGIF ? "image/gif" : format === "png" ? "image/png" : "image/webp",
    payload,
  };
};

const formatResizeKeySuffix = (params: ResizeParams): string =>
  `w=${params.width ?? ""}&h=${params.height ?? ""}&fit=${params.fit}&format=${params.format}`;

export const buildCanonicalCacheKey = (
  pathname: string,
  searchParams: URLSearchParams,
  ignoreQueryParams = false,
): string | null => {
  const normalizedPath = pathname
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(decodeURIComponent(segment).toLowerCase()))
    .join("/");
  if (!normalizedPath) return null;
  if (ignoreQueryParams) {
    return `v2:${normalizedPath}`;
  }
  const params = parseResizeParams(searchParams);
  return `v2:${normalizedPath}?${formatResizeKeySuffix(params)}`;
};

export const getCacheKey = (req: Request, ignoreQueryParams = false): string | null => {
  try {
    const url = new URL(req.originalUrl, "http://localhost");
    return buildCanonicalCacheKey(url.pathname, url.searchParams, ignoreQueryParams);
  } catch (err) {
    console.error("[error] [getCacheKey] %s", sanitizeLogValue(req.originalUrl), err);
    return null;
  }
};

export const getCacheKeyFromUrl = (url: string, ignoreQueryParams = false): string | null => {
  try {
    const parsedUrl = new URL(url);
    return buildCanonicalCacheKey(parsedUrl.pathname, parsedUrl.searchParams, ignoreQueryParams);
  } catch (err) {
    console.error("[error] [getCacheKeyFromUrl] %s", sanitizeLogValue(url), err);
    return null;
  }
};

const getEquityLogoName = (country: string, ticker: string) => {
  return EQUITY_LOGO_ALIASES[`${country.toUpperCase()}:${ticker.toUpperCase()}`] ?? ticker;
};

const cacheRenderedImageIfBounded = async (Key: string, payload: Buffer, contentType: string): Promise<void> => {
  if (payload.length <= MAX_CACHED_IMAGE_BYTES) {
    await setCache({ Key, Body: payload, ContentType: contentType }, DEFAULT_CACHE_TTL_SECONDS);
  }
};

const handleAssetImageResize = async (
  req: Request,
  res: Response,
  {
    cacheKey,
    assetsRoot,
    name,
  }: {
    cacheKey: string | null;
    assetsRoot: string;
    name: string;
  },
) => {
  if (!cacheKey || !isSafePathSegment(name)) {
    return res
      .status(400)
      .set({
        "Cache-Control": MAX_AGE_1_YEAR,
        "CDN-Cache-Control": MAX_AGE_1_YEAR,
      })
      .send("BAD REQUEST");
  }

  let resizeParams: ResizeParams;
  try {
    resizeParams = extractParams(req);
  } catch {
    return res
      .status(400)
      .set({
        "Cache-Control": MAX_AGE_1_YEAR,
        "CDN-Cache-Control": MAX_AGE_1_YEAR,
      })
      .send("BAD REQUEST");
  }

  let _contentType: string;
  let _payload: Buffer;
  const cacheObject = await getCache(cacheKey);

  if (cacheObject) {
    _contentType = cacheObject.ContentType;
    _payload = cacheObject.Body;
  } else {
    const image = await getImage(name, assetsRoot);
    if (!image) {
      return res
        .status(404)
        .set({
          "Cache-Control": MAX_AGE_4_HOURS,
          "CDN-Cache-Control": MAX_AGE_4_HOURS,
        })
        .send("NOT FOUND");
    }

    const { payload, contentType } = await resizeImage(resizeParams, image);
    await cacheRenderedImageIfBounded(cacheKey, payload, contentType);
    _contentType = contentType;
    _payload = payload;
  }

  return res
    .status(200)
    .set({
      "Content-Type": _contentType,
      "Cache-Control": MAX_AGE_1_YEAR,
      "CDN-Cache-Control": MAX_AGE_1_YEAR,
    })
    .send(_payload);
};

export const handleEquityImageResize = async (req: Request, res: Response) => {
  try {
    const { country, ticker } = req.params;
    if (!isSafePathSegment(country) || !isSafePathSegment(ticker)) {
      return res
        .status(400)
        .set({
          "Cache-Control": MAX_AGE_1_YEAR,
          "CDN-Cache-Control": MAX_AGE_1_YEAR,
        })
        .send("BAD REQUEST");
    }

    if (country !== "US") {
      return res
        .status(404)
        .set({
          "Cache-Control": MAX_AGE_4_HOURS,
          "CDN-Cache-Control": MAX_AGE_4_HOURS,
        })
        .send("NOT FOUND");
    }

    return await handleAssetImageResize(req, res, {
      cacheKey: getCacheKey(req),
      assetsRoot: EQUITY_ASSETS_ROOT,
      name: getEquityLogoName(country, ticker),
    });
  } catch (err) {
    console.error("[error] [handleEquityImageResize] %s", sanitizeLogValue(req.url), err);
    return res
      .status(500)
      .set({ "Cache-Control": MAX_AGE_10_MINUTES, "CDN-Cache-Control": MAX_AGE_10_MINUTES })
      .send("ERROR");
  }
};

export const handleEquityCountryFlagResize = async (req: Request, res: Response) => {
  try {
    const { country } = req.params;
    if (!isSafePathSegment(country)) {
      return res
        .status(400)
        .set({
          "Cache-Control": MAX_AGE_1_YEAR,
          "CDN-Cache-Control": MAX_AGE_1_YEAR,
        })
        .send("BAD REQUEST");
    }

    return await handleAssetImageResize(req, res, {
      cacheKey: getCacheKey(req),
      assetsRoot: EQUITY_FLAGS_ROOT,
      name: country,
    });
  } catch (err) {
    console.error("[error] [handleEquityCountryFlagResize] %s", sanitizeLogValue(req.url), err);
    return res
      .status(500)
      .set({ "Cache-Control": MAX_AGE_10_MINUTES, "CDN-Cache-Control": MAX_AGE_10_MINUTES })
      .send("ERROR");
  }
};

export const handleImageResize = async (req: Request, res: Response) => {
  try {
    const { category, name } = req.params;
    if (!isSafePathSegment(name)) {
      return res
        .status(400)
        .set({
          "Cache-Control": MAX_AGE_1_YEAR,
          "CDN-Cache-Control": MAX_AGE_1_YEAR,
        })
        .send("BAD REQUEST");
    }

    if (!Object.hasOwn(ASSETS_ROOT_MAP, category)) {
      console.error("[error] [handleImageResize] invalid category %s", sanitizeLogValue(req.originalUrl));
      return res
        .status(404)
        .set({
          "Cache-Control": MAX_AGE_4_HOURS,
          "CDN-Cache-Control": MAX_AGE_4_HOURS,
        })
        .send("NOT FOUND");
    }

    const assetsRoot = ASSETS_ROOT_MAP[category];
    if (!assetsRoot) {
      return res.status(200).send("TOKEN ICONS NOT SUPPORTED YET");
    }

    const Key = getCacheKey(req);
    return await handleAssetImageResize(req, res, {
      cacheKey: Key,
      assetsRoot,
      name,
    });
  } catch (err) {
    console.error("[error] [handleImageResize] %s", sanitizeLogValue(req.url), err);
    return res
      .status(500)
      .set({ "Cache-Control": MAX_AGE_10_MINUTES, "CDN-Cache-Control": MAX_AGE_10_MINUTES })
      .send("ERROR");
  }
};

// cacheKey includes both the path and query params
export const getResizeImageResponse = async (cacheKey: string, params: ResizeParams, buffer: Buffer) => {
  try {
    const cacheObject = await getCache(cacheKey);
    if (cacheObject) {
      return new Response(new Uint8Array(cacheObject.Body), {
        headers: {
          "Content-Type": cacheObject.ContentType,
          "Cache-Control": MAX_AGE_1_YEAR,
          "CDN-Cache-Control": MAX_AGE_1_YEAR,
        },
        status: 200,
      });
    }

    const { payload, contentType } = await resizeImageBuffer(params, buffer);
    await cacheRenderedImageIfBounded(cacheKey, payload, contentType);
    return new Response(new Uint8Array(payload), {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": MAX_AGE_1_YEAR,
        "CDN-Cache-Control": MAX_AGE_1_YEAR,
      },
      status: 200,
    });
  } catch (error) {
    console.error("[error] [getResizeImageResponse] %s %s", sanitizeLogValue(cacheKey), JSON.stringify(params));
    console.error(error);
    return new Response("ERROR", {
      headers: {
        "Cache-Control": MAX_AGE_10_MINUTES,
        "CDN-Cache-Control": MAX_AGE_10_MINUTES,
      },
      status: 500,
    });
  }
};

export function getSrcPath(src: string, assetsRoot: string): string | null {
  if (!isSafePathSegment(src)) return null;
  const index = getAssetDirectoryIndex(assetsRoot);
  if (!index) return null;
  const matched =
    index.stems.get(src.toLowerCase()) ?? (index.files.has(src) ? path.resolve(index.root, src) : null);
  if (!matched) return null;
  const resolved = path.resolve(matched);
  if (!resolved.startsWith(index.root + path.sep) || !resolved.startsWith(ASSETS_BASE_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export const getRemoteImageBuffer = async (src: string): Promise<{ buffer: Buffer; format: string } | null> => {
  try {
    const parsed = parseSafeRemoteUrl(src);
    const hostname = parsed.hostname.toLowerCase();
    if (blacklistedDomains.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))) {
      return null;
    }
    parsed.pathname = parsed.pathname.replace("/thumb/", "/large/");
    const { buffer, contentType, ok, status, responseUrl } = await fetchBufferWithTimeout(
      parsed.href,
      IMAGE_FETCH_TIMEOUT_MS,
    );
    if (!ok || !contentType?.toLowerCase().startsWith("image/")) {
      console.error(
        "[error] [getImage] invalid response %s %s %s",
        status,
        sanitizeLogValue(contentType ?? "unknown"),
        sanitizeLogValue(responseUrl),
      );
      return null;
    }
    const metadata = await sharp(buffer, SHARP_INPUT_OPTIONS).metadata();
    if (!metadata.format || !ALLOWED_RASTER_FORMATS.has(metadata.format)) {
      return null;
    }
    return { buffer, format: metadata.format };
  } catch (error) {
    console.error("[error] [getImage]", error);
    return null;
  }
};

export const getImage = async (src: string, assetsRoot?: string) => {
  try {
    if (!assetsRoot) {
      return null;
    }
    const srcPath = getSrcPath(src, assetsRoot);
    if (!srcPath || !srcPath.startsWith(ASSETS_BASE_DIR + path.sep)) {
      return null;
    }
    const image = sharp(srcPath, SHARP_INPUT_OPTIONS);
    const metadata = await image.metadata();
    if (metadata.format) imageFormatCache.set(image, metadata.format);
    return image;
  } catch (error) {
    console.error("[error] [getImage]", error);
    return null;
  }
};

export const isImage = async (buffer: Buffer) => {
  try {
    const metadata = await sharp(buffer, SHARP_INPUT_OPTIONS).metadata();
    return Boolean(metadata.format && ALLOWED_RASTER_FORMATS.has(metadata.format));
  } catch {
    return false;
  }
};
