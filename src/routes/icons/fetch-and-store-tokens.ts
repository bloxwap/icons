import { Request, Response } from "express";
import { getCache, saveFileToS3AndCache } from "../../utils/cache-client";
import { doesFileExistInS3 } from "../../utils/s3-client";
import { TOKEN_LIST_CACHE_KEY, TokenList, compileTokenList } from "../token-list";
import { fetchBufferWithTimeout } from "../../utils/async-timeout";

const TOKEN_IMAGE_FETCH_TIMEOUT_MS = 8000;
const FETCH_CONCURRENCY = 8;

export default async (req: Request, res: Response) => {
  const { authorization } = req.headers;
  if (authorization !== "Llama " + process.env.ADMIN_AUTH) {
    return res.status(403).send("UNAUTHORIZED");
  }

  try {
    let tokenList: TokenList;
    const cached = await getCache(TOKEN_LIST_CACHE_KEY);
    if (cached) {
      const { Body } = cached;
      tokenList = JSON.parse(Body.toString("utf-8"));
    } else {
      tokenList = await compileTokenList();
    }

    const tasks: Array<{ key: string; imgUrl: string }> = [];

    for (const chain in tokenList.tokens) {
      for (const token in tokenList.tokens[chain]) {
        const imgUrl = tokenList.tokens[chain][token];
        if (imgUrl.startsWith("https://assets.coingecko.com")) {
          tasks.push({ key: `token/${chain}/${token}`, imgUrl });
        }
      }
    }

    const geckoTokens = tokenList.gecko ?? {};
    for (const geckoId in geckoTokens) {
      const imgUrl = geckoTokens[geckoId];
      if (imgUrl.startsWith("https://assets.coingecko.com")) {
        tasks.push({ key: `token/gecko/${geckoId}`, imgUrl });
      }
    }

    let processed = 0;
    let cursor = 0;
    const workerCount = Math.min(FETCH_CONCURRENCY, tasks.length);

    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < tasks.length) {
          const task = tasks[cursor++];
          await fetchAndSaveTokenImage(task.key, task.imgUrl);
          processed++;
          if (processed % 25 === 0) {
            console.log(`processed ${processed}`);
          }
        }
      }),
    );

    return res.status(200).send("success");
  } catch (error: unknown) {
    console.error("[error] [fetch-and-store-tokens]", error);
    return res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
};

const fetchAndSaveTokenImage = async (key: string, imgUrl: string) => {
  if (!imgUrl.startsWith("https://assets.coingecko.com")) return;

  const exists = await doesFileExistInS3(key);
  if (exists) return;

  const tokenImage = await fetchBufferWithTimeout(imgUrl.replace("/thumb/", "/large/"), TOKEN_IMAGE_FETCH_TIMEOUT_MS);

  if (isValidImage(tokenImage)) {
    await saveFileToS3AndCache({
      Key: key,
      Body: tokenImage.buffer,
      ContentType: tokenImage.contentType || "image/jpeg",
    });

    console.log(`saved ${imgUrl}`);
  }
};

const isValidImage = (res: { contentType: string | null; ok: boolean }) => {
  return !!(res.ok && res.contentType?.startsWith("image"));
};
