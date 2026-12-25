import { deleteFileFromS3AndCache, purgeCloudflareCache } from "../utils/cache-client";
import { Request, Response } from "express";
import { getCacheKeyFromUrl } from "../utils/image-resize";
import { sanitizeLogValue, verifyAdminAuthorization } from "../utils/admin-auth";

const MAX_PURGE_URLS = 30;
const MAX_PURGE_URL_LENGTH = 2048;

const isValidPurgeUrl = (value: unknown): value is string => {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_PURGE_URL_LENGTH || value !== value.trim()) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && parsed.username === "" && parsed.password === "";
  } catch {
    return false;
  }
};

// POST endpoint to purge a given URL from both CDN and redis cache
export const purgeHandler = async (req: Request, res: Response) => {
  const authorization = req?.headers?.authorization;
  const auth = verifyAdminAuthorization(authorization);
  if (!auth.ok) {
    console.error("[error] [purge] %s (authorization header present: %s)", auth.body, Boolean(authorization));
    return res.status(auth.status).send(auth.body);
  }

  const body = req.body as { urls?: unknown } | undefined;
  const urls = body?.urls;
  if (!urls || !Array.isArray(urls) || urls.length === 0) {
    return res.status(400).send("MISSING URL");
  }
  if (urls.length > MAX_PURGE_URLS) {
    return res.status(400).send("BAD REQUEST");
  }
  const validUrls: string[] = [];
  for (let i = 0; i < urls.length; i++) {
    if (!(i in urls) || !isValidPurgeUrl(urls[i])) {
      return res.status(400).send("BAD REQUEST");
    }
    validUrls.push(urls[i] as string);
  }

  try {
    console.log("[purge] %s", sanitizeLogValue(JSON.stringify({ urls: validUrls })));
    const Keys = validUrls.map((url) => getCacheKeyFromUrl(url)).filter((key): key is string => key !== null);

    const [resNonCf, resCf] = await Promise.all([
      Promise.all(Keys.map((Key) => deleteFileFromS3AndCache(Key))),
      purgeCloudflareCache(validUrls),
    ]);
    const nonCfFails = resNonCf.some((res) => res !== true);
    const cfFails = resCf !== true;
    if (nonCfFails || cfFails) {
      return res.status(500).send("ERROR");
    } else {
      return res.status(200).send("DONE");
    }
  } catch (e) {
    console.error("[error] [purge] %s", sanitizeLogValue(JSON.stringify(validUrls)), e);
    return res.status(500).send("ERROR");
  }
};

export default purgeHandler;
