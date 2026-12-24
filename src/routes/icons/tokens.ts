import {
  MAX_CACHED_IMAGE_BYTES,
  extractParams,
  getCacheKey,
  getImage,
  getRemoteImageBuffer,
  hasLocalAsset,
  isSafePathSegment,
  resizeImage,
  resizeImageBuffer,
} from "../../utils/image-resize";
import {
  DEFAULT_CACHE_TTL_SECONDS,
  getCache,
  getFileFromS3OrCacheBuffer,
  saveFileToS3AndCache,
  setCache,
} from "../../utils/cache-client";
import { sanitizeLogValue } from "../../utils/admin-auth";
import { Request, Response } from "express";
import {
  MAX_AGE_1_YEAR,
  MAX_AGE_10_MINUTES,
  MAX_AGE_4_HOURS,
  ttlForEveryIntervalOf,
} from "../../utils/cache-control-helper";
import {
  GECKO_LOGO_LIST_CACHE_KEY,
  TOKEN_LIST_CACHE_KEY,
  TokenList,
  compileGeckoLogoList,
  compileTokenList,
} from "../token-list";

const TOKEN_ASSETS_ROOT = "assets/tokens";
const GECKO_TOKEN_ASSETS_SUBDIR = "gecko";
const GECKO_TOKEN_S3_PREFIX = "token/gecko";
const geckoIdPattern = /^[a-z0-9._-]+$/;
const chainIdPattern = /^(0|[1-9]\d*)$/;

const cacheRenderedIcon = async (Key: string, Body: Buffer, ContentType: string) => {
  if (Body.length <= MAX_CACHED_IMAGE_BYTES) {
    await setCache({ Key, Body, ContentType }, DEFAULT_CACHE_TTL_SECONDS);
  }
};

const chainIconUrls: { [chainId: number]: string } = {
  1: "ethereum",
  56: "binance",
  42161: "ethereum",
  10: "ethereum",
  66: "okexchain",
  288: "ethereum",
  1666600000: "harmony",
  128: "heco",
  106: "velas",
  24462: "oasis",
  199: "bittorrent",
  1285: "moonriver",
  1284: "moonbeam",
  122: "fuse",
  2000: "dogechain",
  25: "cronos",
  42220: "celo",
  1313161554: "ethereum",
  43114: "avax",
  8217: "klaytn",
  250: "fantom",
  100: "gnosis",
  137: "polygon",
  534352: "scroll",
  8453: "ethereum",
  81457: "ethereum",
  146: "sonic",
  80094: "berachain",
  98866: "plume-mainnet",
  130: "unichain",
  4326: 'megaeth',
  143: 'monad',
  57073: 'ink',
  480: 'worldchain',
  9745: 'plasma',
  4217: 'tempo',
};

const blacklistedTokens = new Set(["0x2338a5d62E9A766289934e8d2e83a443e8065b83"].map((token) => token.toLowerCase()));

let tokenListMemoryCache: { value: TokenList; expiresAt: number } | null = null;
let tokenListInFlight: Promise<TokenList> | null = null;

const getOwn = <T>(record: Record<string | number, T> | null | undefined, key: string | number): T | undefined => {
  if (!record || typeof record !== "object") return undefined;
  return Object.hasOwn(record, key) ? record[key] : undefined;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isValidTokenList = (value: unknown): value is TokenList => {
  if (!isPlainObject(value) || !isPlainObject(value.tokens)) {
    return false;
  }
  if (value.gecko !== undefined && !isPlainObject(value.gecko)) {
    return false;
  }
  if (value.geckoPlatforms !== undefined && !isPlainObject(value.geckoPlatforms)) {
    return false;
  }
  return true;
};

const getTokenList = async (): Promise<TokenList> => {
  const now = Date.now();
  if (tokenListMemoryCache && tokenListMemoryCache.expiresAt > now) {
    return tokenListMemoryCache.value;
  }
  if (tokenListInFlight) {
    return tokenListInFlight;
  }

  tokenListInFlight = (async () => {
    const ttlSeconds = ttlForEveryIntervalOf(3600);
    const tokenListCache = await getCache(TOKEN_LIST_CACHE_KEY);
    if (tokenListCache) {
      try {
        const parsed: unknown = JSON.parse(tokenListCache.Body.toString());
        if (isValidTokenList(parsed)) {
          tokenListMemoryCache = { value: parsed, expiresAt: Date.now() + ttlSeconds * 1000 };
          return parsed;
        }
      } catch (error) {
        console.error("[error] [getTokenList] invalid cached token list", error);
      }
    }

    const tokenList = await compileTokenList();
    const tokenListPayload = JSON.stringify(tokenList);
    await setCache(
      { Key: TOKEN_LIST_CACHE_KEY, Body: Buffer.from(tokenListPayload), ContentType: "application/json" },
      ttlSeconds,
    );
    tokenListMemoryCache = { value: tokenList, expiresAt: Date.now() + ttlSeconds * 1000 };
    return tokenList;
  })().finally(() => {
    tokenListInFlight = null;
  });

  return tokenListInFlight;
};

let geckoLogoListMemoryCache: { value: Record<string, string>; expiresAt: number } | null = null;
let geckoLogoListInFlight: Promise<Record<string, string>> | null = null;

const getGeckoLogoList = async (): Promise<Record<string, string>> => {
  const now = Date.now();
  if (geckoLogoListMemoryCache && geckoLogoListMemoryCache.expiresAt > now) {
    return geckoLogoListMemoryCache.value;
  }
  if (geckoLogoListInFlight) {
    return geckoLogoListInFlight;
  }

  geckoLogoListInFlight = (async () => {
    const ttlSeconds = ttlForEveryIntervalOf(3600);
    const geckoLogoListCache = await getCache(GECKO_LOGO_LIST_CACHE_KEY);
    if (geckoLogoListCache) {
      try {
        const parsed: unknown = JSON.parse(geckoLogoListCache.Body.toString());
        if (isPlainObject(parsed)) {
          const valid = parsed as Record<string, string>;
          geckoLogoListMemoryCache = { value: valid, expiresAt: Date.now() + ttlSeconds * 1000 };
          return valid;
        }
      } catch (error) {
        console.error("[error] [getGeckoLogoList] invalid cached gecko logo list", error);
      }
    }

    const geckoLogoList = await compileGeckoLogoList();
    await setCache(
      { Key: GECKO_LOGO_LIST_CACHE_KEY, Body: Buffer.from(JSON.stringify(geckoLogoList)), ContentType: "application/json" },
      ttlSeconds,
    );
    geckoLogoListMemoryCache = { value: geckoLogoList, expiresAt: Date.now() + ttlSeconds * 1000 };
    return geckoLogoList;
  })().finally(() => {
    geckoLogoListInFlight = null;
  });

  return geckoLogoListInFlight;
};

const normalizeGeckoId = (value: string) => value.trim().toLowerCase();

const GECKO_TOKEN_ASSET_ROOTS = [
  `${TOKEN_ASSETS_ROOT}/${GECKO_TOKEN_ASSETS_SUBDIR}`,
  TOKEN_ASSETS_ROOT,
];

const hasLocalTokenIcon = (tokenId: string, assetsRoots: string[]) => {
  for (const assetsRoot of assetsRoots) {
    if (hasLocalAsset(tokenId, assetsRoot)) {
      return assetsRoot;
    }
  }
  return null;
};

const getLocalTokenIcon = async (tokenId: string, assetsRoots: string[]) => {
  for (const assetsRoot of assetsRoots) {
    try {
      if (hasLocalAsset(tokenId, assetsRoot)) {
        const image = await getImage(tokenId, assetsRoot);
        if (image) return image;
      }
    } catch (error) {
      continue;
    }
  }
  return null;
};

const hasLocalGeckoTokenIcon = (geckoId: string) => hasLocalTokenIcon(geckoId, GECKO_TOKEN_ASSET_ROOTS);

const getLocalGeckoTokenIcon = async (geckoId: string) => {
  return getLocalTokenIcon(geckoId, GECKO_TOKEN_ASSET_ROOTS);
};

const hasLocalChainTokenIcon = (chainId: string, tokenAddress: string) =>
  hasLocalAsset(tokenAddress, `${TOKEN_ASSETS_ROOT}/${chainId}`);

const getLocalChainTokenIcon = async (chainId: string, tokenAddress: string) => {
  return getLocalTokenIcon(
    tokenAddress,
    [`${TOKEN_ASSETS_ROOT}/${chainId}`],
  );
};

type ResolvedTokenIcon =
  | {
      type: "image";
      image: NonNullable<Awaited<ReturnType<typeof getImage>>>;
    }
  | {
      type: "buffer";
      buffer: Buffer;
    };

const resizeResolvedTokenIcon = (resizeParams: Parameters<typeof resizeImage>[0], icon: ResolvedTokenIcon) => {
  if (icon.type === "image") {
    return resizeImage(resizeParams, icon.image);
  }

  return resizeImageBuffer(resizeParams, icon.buffer);
};

const getS3TokenImage = async (chainId: string, tokenAddress: string) => {
  const normalizedTokenAddress = tokenAddress.toLowerCase();
  return getFileFromS3OrCacheBuffer(`token/${chainId}/${normalizedTokenAddress}`);
};

const resolveChainTokenIcon = async (chainId: string, tokenAddress: string, tokenList: TokenList) => {
  const normalizedTokenAddress = tokenAddress.toLowerCase();
  if (blacklistedTokens.has(normalizedTokenAddress)) {
    return null;
  }

  const localTokenImage = await getLocalChainTokenIcon(chainId, normalizedTokenAddress);
  if (localTokenImage) {
    return {
      type: "image",
      image: localTokenImage,
    } satisfies ResolvedTokenIcon;
  }

  const buffer = await getS3TokenImage(chainId, normalizedTokenAddress);
  if (buffer) {
    return {
      type: "buffer",
      buffer,
    } satisfies ResolvedTokenIcon;
  }

  const tokens = getOwn(tokenList.tokens, Number(chainId));
  const candidateUrl = tokens
    ? getOwn(tokens, tokenAddress) ?? getOwn(tokens, normalizedTokenAddress)
    : undefined;
  const imgUrl = typeof candidateUrl === "string" ? candidateUrl : null;
  const remote = imgUrl ? await getRemoteImageBuffer(imgUrl) : null;
  if (!imgUrl || !remote) {
    return null;
  }

  await saveFileToS3AndCache({
    Key: `token/${chainId}/${normalizedTokenAddress}`,
    Body: remote.buffer,
    ContentType: `image/${remote.format}`,
  });

  return {
    type: "buffer",
    buffer: remote.buffer,
  } satisfies ResolvedTokenIcon;
};

const resolveGeckoPlatformTokenIcon = async (geckoId: string) => {
  const tokenList = await getTokenList();
  const rawPlatformTokens = getOwn(tokenList.geckoPlatforms, geckoId);
  const platformTokens = Array.isArray(rawPlatformTokens) ? rawPlatformTokens : [];

  for (const platformToken of platformTokens) {
    if (
      !platformToken ||
      typeof platformToken !== "object" ||
      !Number.isInteger(platformToken.chainId) ||
      platformToken.chainId < 0 ||
      typeof platformToken.tokenAddress !== "string" ||
      !isSafePathSegment(platformToken.tokenAddress)
    ) {
      continue;
    }
    const icon = await resolveChainTokenIcon(String(platformToken.chainId), platformToken.tokenAddress, tokenList);
    if (icon) {
      return icon;
    }
  }

  return null;
};

const sendNotFound = (res: Response, cacheControl = MAX_AGE_4_HOURS) =>
  res
    .status(404)
    .set({
      "Cache-Control": cacheControl,
      "CDN-Cache-Control": cacheControl,
    })
    .send("NOT FOUND");

const sendBadRequest = (res: Response) =>
  res
    .status(400)
    .set({
      "Cache-Control": MAX_AGE_1_YEAR,
      "CDN-Cache-Control": MAX_AGE_1_YEAR,
    })
    .send("BAD REQUEST");

const sendServerError = (res: Response) =>
  res
    .status(500)
    .set({
      "Cache-Control": MAX_AGE_10_MINUTES,
      "CDN-Cache-Control": MAX_AGE_10_MINUTES,
    })
    .send("ERROR");

const sendImage = (res: Response, contentType: string, payload: Buffer) =>
  res
    .status(200)
    .set({
      "Content-Type": contentType,
      "Cache-Control": MAX_AGE_1_YEAR,
      "CDN-Cache-Control": MAX_AGE_1_YEAR,
    })
    .send(payload);

const serveGeckoTokenIcon = async (req: Request, res: Response, rawGeckoId: string) => {
  if (typeof rawGeckoId !== "string") {
    return sendBadRequest(res);
  }
  const geckoId = normalizeGeckoId(rawGeckoId);
  if (!geckoIdPattern.test(geckoId) || !isSafePathSegment(geckoId)) {
    return sendBadRequest(res);
  }

  const cacheKey = getCacheKey(req);
  if (!cacheKey) {
    return sendBadRequest(res);
  }

  if (hasLocalGeckoTokenIcon(geckoId)) {
    const cachedLocal = await getCache(`local:${cacheKey}`);
    if (cachedLocal) {
      return sendImage(res, cachedLocal.ContentType, cachedLocal.Body);
    }
    const localImage = await getLocalGeckoTokenIcon(geckoId);
    if (localImage) {
      const resizeParams = extractParams(req);
      const { contentType, payload } = await resizeImage(resizeParams, localImage);
      await cacheRenderedIcon(`local:${cacheKey}`, payload, contentType);
      return sendImage(res, contentType, payload);
    }
  }

  const tokenList = await getTokenList();
  const platformTokens = getOwn(tokenList.geckoPlatforms, geckoId);
  if (Array.isArray(platformTokens) && platformTokens.length > 0) {
    const platformCacheKey = `platform:${cacheKey}`;
    const cachedPlatform = await getCache(platformCacheKey);
    if (cachedPlatform) {
      return sendImage(res, cachedPlatform.ContentType, cachedPlatform.Body);
    }

    const platformTokenIcon = await resolveGeckoPlatformTokenIcon(geckoId);
    if (platformTokenIcon) {
      const resizeParams = extractParams(req);
      const { contentType, payload } = await resizeResolvedTokenIcon(resizeParams, platformTokenIcon);
      await cacheRenderedIcon(platformCacheKey, payload, contentType);
      return sendImage(res, contentType, payload);
    }
  }

  const cached = await getCache(cacheKey);
  if (cached) {
    return sendImage(res, cached.ContentType, cached.Body);
  }

  const resizeParams = extractParams(req);
  const rawCacheKey = `${GECKO_TOKEN_S3_PREFIX}/${geckoId}`;
  const buffer = await getFileFromS3OrCacheBuffer(rawCacheKey);
  if (buffer) {
    const { contentType, payload } = await resizeImageBuffer(resizeParams, buffer);
    await cacheRenderedIcon(cacheKey, payload, contentType);
    return sendImage(res, contentType, payload);
  }

  const geckoLogoList = await getGeckoLogoList();
  const candidateUrl = getOwn(geckoLogoList, geckoId);
  const imgUrl = typeof candidateUrl === "string" ? candidateUrl : null;
  const remote = imgUrl ? await getRemoteImageBuffer(imgUrl) : null;
  if (!imgUrl || !remote) {
    return sendNotFound(res, MAX_AGE_10_MINUTES);
  }

  await saveFileToS3AndCache({
    Key: rawCacheKey,
    Body: remote.buffer,
    ContentType: `image/${remote.format}`,
  });

  const { contentType, payload } = await resizeImageBuffer(resizeParams, remote.buffer);
  await cacheRenderedIcon(cacheKey, payload, contentType);
  return sendImage(res, contentType, payload);
};

export const geckoTokensHandler = async (req: Request, res: Response) => {
  try {
    return await serveGeckoTokenIcon(req, res, req.params.geckoId);
  } catch (error) {
    console.error("[error] [geckoTokensHandler] %s", sanitizeLogValue(req.originalUrl), error);
    if (!res.headersSent) {
      return sendServerError(res);
    }
  }
};

// express app handler for route /tokens/:chainId/:tokenAddress
export default async (req: Request, res: Response) => {
  try {
    const { chainId, tokenAddress } = req.params;
    if (
      typeof chainId !== "string" ||
      chainId.length > 20 ||
      !chainIdPattern.test(chainId) ||
      !isSafePathSegment(tokenAddress)
    ) {
      return sendBadRequest(res);
    }

    const normalizedTokenAddress = tokenAddress.toLowerCase();

    if (blacklistedTokens.has(normalizedTokenAddress)) {
      return sendNotFound(res);
    }

    const cacheKey = getCacheKey(req);
    if (!cacheKey) {
      return sendBadRequest(res);
    }

    if (hasLocalChainTokenIcon(chainId, normalizedTokenAddress)) {
      const localCacheKey = `local:${cacheKey}`;
      const cachedLocal = await getCache(localCacheKey);
      if (cachedLocal) {
        return sendImage(res, cachedLocal.ContentType, cachedLocal.Body);
      }
      const localTokenImage = await getLocalChainTokenIcon(chainId, normalizedTokenAddress);
      if (localTokenImage) {
        const resizeParams = extractParams(req);
        const { contentType, payload } = await resizeImage(resizeParams, localTokenImage);
        await cacheRenderedIcon(localCacheKey, payload, contentType);
        return sendImage(res, contentType, payload);
      }
    }

    const geckoId = chainId === "0" ? normalizeGeckoId(tokenAddress) : null;
    if (geckoId && geckoIdPattern.test(geckoId)) {
      if (hasLocalGeckoTokenIcon(geckoId)) {
        const localCacheKey = `local:${cacheKey}`;
        const cachedLocal = await getCache(localCacheKey);
        if (cachedLocal) {
          return sendImage(res, cachedLocal.ContentType, cachedLocal.Body);
        }
        const localGeckoImage = await getLocalGeckoTokenIcon(geckoId);
        if (localGeckoImage) {
          const resizeParams = extractParams(req);
          const { contentType, payload } = await resizeImage(resizeParams, localGeckoImage);
          await cacheRenderedIcon(localCacheKey, payload, contentType);
          return sendImage(res, contentType, payload);
        }
      }

      const tokenList = await getTokenList();
      const platformTokens = getOwn(tokenList.geckoPlatforms, geckoId);
      if (Array.isArray(platformTokens) && platformTokens.length > 0) {
        const platformCacheKey = `platform:${cacheKey}`;
        const cachedPlatform = await getCache(platformCacheKey);
        if (cachedPlatform) {
          return sendImage(res, cachedPlatform.ContentType, cachedPlatform.Body);
        }
        const platformTokenIcon = await resolveGeckoPlatformTokenIcon(geckoId);
        if (platformTokenIcon) {
          const resizeParams = extractParams(req);
          const { contentType, payload } = await resizeResolvedTokenIcon(resizeParams, platformTokenIcon);
          await cacheRenderedIcon(platformCacheKey, payload, contentType);
          return sendImage(res, contentType, payload);
        }
      }
    }

    const cached = await getCache(cacheKey);
    if (cached) {
      // if requested processed image is cached, just return it
      return sendImage(res, cached.ContentType, cached.Body);
    }

    const resizeParams = extractParams(req);
    let _contentType: string;
    let _payload: Buffer;

    const chainIconName = getOwn(chainIconUrls, Number(chainId));
    if (normalizedTokenAddress === "0x0000000000000000000000000000000000000000" && chainIconName) {
      // if tokenAddress is 0x0, return chain icon
      const image = await getImage(chainIconName, "assets/agg_icons");
      if (!image) {
        return sendNotFound(res);
      }
      const { contentType, payload } = await resizeImage(resizeParams, image);
      _contentType = contentType;
      _payload = payload;
    } else {
      // check if we cached the HD token image on S3 or redis using canonical keys
      const s3Key = `token/${chainId}/${normalizedTokenAddress}`;
      const buffer = await getFileFromS3OrCacheBuffer(s3Key);
      if (buffer) {
        // if we have the HD token image, resize it and return
        const { contentType, payload } = await resizeImageBuffer(resizeParams, buffer);
        _contentType = contentType;
        _payload = payload;
      } else {
        // if we don't have the HD token image, will need to fetch it using the url from token-list
        // first we need to get the token list
        const rawGeckoImgUrl = chainId === "0" ? getOwn(await getGeckoLogoList(), normalizedTokenAddress) : undefined;
        const geckoImgUrl = typeof rawGeckoImgUrl === "string" ? rawGeckoImgUrl : null;
        if (geckoImgUrl) {
          const rawCacheKey = `${GECKO_TOKEN_S3_PREFIX}/${normalizedTokenAddress}`;
          const rawGeckoBuffer = await getFileFromS3OrCacheBuffer(rawCacheKey);
          if (rawGeckoBuffer) {
            const { contentType, payload } = await resizeImageBuffer(resizeParams, rawGeckoBuffer);
            await cacheRenderedIcon(cacheKey, payload, contentType);
            return sendImage(res, contentType, payload);
          }
          const remoteGecko = await getRemoteImageBuffer(geckoImgUrl);
          if (!remoteGecko) {
            return sendNotFound(res, MAX_AGE_10_MINUTES);
          }
          await saveFileToS3AndCache({
            Key: rawCacheKey,
            Body: remoteGecko.buffer,
            ContentType: `image/${remoteGecko.format}`,
          });
          const { contentType, payload } = await resizeImageBuffer(resizeParams, remoteGecko.buffer);
          await cacheRenderedIcon(cacheKey, payload, contentType);
          return sendImage(res, contentType, payload);
        }
        const tokenList = await getTokenList();

        // now we have the token list, fetch the actual token image
        const tokens = getOwn(tokenList.tokens, Number(chainId));
        const candidateUrl = tokens
          ? getOwn(tokens, tokenAddress) ?? getOwn(tokens, normalizedTokenAddress)
          : undefined;
        const imgUrl = typeof candidateUrl === "string" ? candidateUrl : null;
        const remote = imgUrl ? await getRemoteImageBuffer(imgUrl) : null;
        if (!imgUrl || !remote) {
          return sendNotFound(res);
        }
        // save the HD token image to S3 and cache it on redis using canonical keys
        await saveFileToS3AndCache({
          Key: s3Key,
          Body: remote.buffer,
          ContentType: `image/${remote.format}`,
        });

        // generate the resized token image to return
        const { contentType, payload } = await resizeImageBuffer(resizeParams, remote.buffer);
        _contentType = contentType;
        _payload = payload;
      }
    }

    await cacheRenderedIcon(cacheKey, _payload, _contentType);
    return sendImage(res, _contentType, _payload);
  } catch (error) {
    console.error("[error] [tokensHandler] %s", sanitizeLogValue(req.originalUrl), error);
    if (!res.headersSent) {
      return sendServerError(res);
    }
  }
};
