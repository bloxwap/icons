import { Request, Response } from "express";
import { getCache, saveFileToS3AndCache } from "../../utils/cache-client";
import { doesFileExistInS3 } from "../../utils/s3-client";
import { TOKEN_LIST_CACHE_KEY, TokenList, compileTokenList } from "../token-list";
import {
  COINGECKO_ALLOWED_HOSTS,
  fetchBufferWithTimeout,
  parseSafeRemoteUrl,
} from "../../utils/async-timeout";
import { sanitizeLogValue, verifyAdminAuthorization } from "../../utils/admin-auth";
import { detectAllowedRasterFormat, isSafePathSegment } from "../../utils/image-resize";

const TOKEN_IMAGE_FETCH_TIMEOUT_MS = 8000;
const FETCH_CONCURRENCY = 8;
const CHAIN_ID_PATTERN = /^(0|[1-9]\d*)$/;
const GECKO_ID_PATTERN = /^[a-z0-9._-]+$/;

let syncInFlight: Promise<void> | null = null;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isValidTokenList = (value: unknown): value is TokenList => {
  if (!isPlainObject(value) || !isPlainObject(value.tokens)) {
    return false;
  }
  if (value.gecko !== undefined && !isPlainObject(value.gecko)) {
    return false;
  }
  return true;
};

const tryParseCoinGeckoUrl = (value: unknown): URL | null => {
  if (typeof value !== "string") return null;
  try {
    return parseSafeRemoteUrl(value, COINGECKO_ALLOWED_HOSTS);
  } catch {
    return null;
  }
};

const runTokenSync = async (): Promise<void> => {
  let tokenList: TokenList | null = null;
  const cached = await getCache(TOKEN_LIST_CACHE_KEY);
  if (cached) {
    try {
      const parsed: unknown = JSON.parse(cached.Body.toString("utf-8"));
      if (isValidTokenList(parsed)) {
        tokenList = parsed;
      }
    } catch (error) {
      console.error("[error] [fetch-and-store-tokens] invalid cached token list", error);
    }
  }
  if (!tokenList) {
    tokenList = await compileTokenList();
  }

  const tasks: Array<{ key: string; parsedUrl: URL }> = [];

  for (const [chain, chainTokens] of Object.entries(tokenList.tokens)) {
    if (!CHAIN_ID_PATTERN.test(chain) || !Number.isSafeInteger(Number(chain)) || !isPlainObject(chainTokens)) {
      continue;
    }
    for (const [token, imgUrl] of Object.entries(chainTokens)) {
      if (!isSafePathSegment(token)) continue;
      const parsedUrl = tryParseCoinGeckoUrl(imgUrl);
      if (parsedUrl) {
        tasks.push({ key: `token/${chain}/${token.toLowerCase()}`, parsedUrl });
      }
    }
  }

  const geckoTokens = isPlainObject(tokenList.gecko) ? tokenList.gecko : {};
  for (const [geckoId, imgUrl] of Object.entries(geckoTokens)) {
    const normalizedGeckoId = geckoId.toLowerCase();
    if (!GECKO_ID_PATTERN.test(normalizedGeckoId) || !isSafePathSegment(normalizedGeckoId)) continue;
    const parsedUrl = tryParseCoinGeckoUrl(imgUrl);
    if (parsedUrl) {
      tasks.push({ key: `token/gecko/${normalizedGeckoId}`, parsedUrl });
    }
  }

  let processed = 0;
  let cursor = 0;
  const workerCount = Math.min(FETCH_CONCURRENCY, tasks.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < tasks.length) {
        const task = tasks[cursor++];
        await fetchAndSaveTokenImage(task.key, task.parsedUrl);
        processed++;
        if (processed % 25 === 0) {
          console.log("processed %d", processed);
        }
      }
    }),
  );
};

export const fetchAndStoreTokensHandler = async (req: Request, res: Response) => {
  const authorization = req?.headers?.authorization;
  const auth = verifyAdminAuthorization(authorization);
  if (!auth.ok) {
    return res.status(auth.status).send(auth.body);
  }

  try {
    if (!syncInFlight) {
      syncInFlight = runTokenSync().finally(() => {
        syncInFlight = null;
      });
    }
    await syncInFlight;

    return res.status(200).send("success");
  } catch (error: unknown) {
    console.error("[error] [fetch-and-store-tokens]", error);
    return res.status(500).json({ error: "INTERNAL_ERROR" });
  }
};

export default fetchAndStoreTokensHandler;

const fetchAndSaveTokenImage = async (key: string, parsed: URL) => {
  try {
    const exists = await doesFileExistInS3(key);
    if (exists) return;

    parsed.pathname = parsed.pathname.replace("/thumb/", "/large/");
    const tokenImage = await fetchBufferWithTimeout(parsed.href, TOKEN_IMAGE_FETCH_TIMEOUT_MS, {
      allowedHosts: COINGECKO_ALLOWED_HOSTS,
    });

    const format = await getValidatedRasterFormat(tokenImage);
    if (format) {
      await saveFileToS3AndCache({
        Key: key,
        Body: tokenImage.buffer,
        ContentType: `image/${format}`,
      });

      console.log("saved %s", sanitizeLogValue(parsed.href));
    }
  } catch (error) {
    console.error("[error] [fetch-and-store-tokens] failed %s", sanitizeLogValue(parsed.href), error);
  }
};

const getValidatedRasterFormat = async (res: {
  buffer: Buffer;
  contentType: string | null;
  ok: boolean;
}): Promise<string | null> => {
  if (!res.ok || !res.contentType?.toLowerCase().startsWith("image/")) {
    return null;
  }
  return detectAllowedRasterFormat(res.buffer);
};
