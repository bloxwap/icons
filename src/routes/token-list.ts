import { getCGTokenCatelog, CoinGeckoCatalog } from "../utils/token-catalog";
import { Response } from "express";
import { setCache, getCache } from "../utils/cache-client";
import { forEveryIntervalOf, ttlForEveryIntervalOf } from "../utils/cache-control-helper";
import { fetchJsonWithTimeout } from "../utils/async-timeout";

export type TokenList = {
  tokens: {
    [chain: number]: {
      [token: string]: string;
    };
  };
  gecko?: {
    [geckoId: string]: string;
  };
  geckoPlatforms?: {
    [geckoId: string]: Array<{
      chainId: number;
      tokenAddress: string;
    }>;
  };
};

const oneInchChains = {
	ethereum: 1,
	bsc: 56,
	polygon: 137,
	optimism: 10,
	arbitrum: 42161,
	gnosis: 100,
	avax: 43114,
	fantom: 250,
	klaytn: 8217,
	aurora: 1313161554,
	zksync: 324,
	base: 8453
};

export const geckoChainsMap: { [chain: string]: number } = {
  ethereum: 1,
  "binance-smart-chain": 56,
  "polygon-pos": 137,
  "optimistic-ethereum": 10,
  "arbitrum-one": 42161,
  avalanche: 43114,
  xdai: 100,
  fantom: 250,
  "klay-token": 8217,
  aurora: 1313161554,
  celo: 42220,
  cronos: 25,
  dogechain: 2000,
  moonriver: 1285,
  bittorrent: 199,
  oasis: 42262,
  velas: 106,
  heco: 128,
  "harmony-shard-0": 1666600000,
  boba: 288,
  "okex-chain": 66,
  fuse: 122,
  moonbeam: 1284,
  base: 8453,
  blast: 81457,
  sonic: 146,
  berachain: 80094,
  zksync: 324,
  "plume-mainnet": 98866,
  unichain: 130,
  scroll: 534352,
  hyperliquid: 999,
  monad: 143,
  plasma: 9745,
  ink: 57073,
  "world-chain": 480,
  megaeth: 4326,
  katana: 747474,
  stable: 988,
  tempo: 4217,
  robinhood: 4663,
};

export const TOKEN_LIST_CACHE_KEY = "token-list-v6";
export const GECKO_LOGO_LIST_CACHE_KEY = "token-gecko-logos-v2";
const TOKEN_LIST_FETCH_TIMEOUT_MS = 8000;

const normalizeLogoUrl = (url: string): string => {
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol === "https:" &&
      parsed.hostname === "coin-images.coingecko.com" &&
      !parsed.username &&
      !parsed.password &&
      !parsed.port
    ) {
      parsed.hostname = "assets.coingecko.com";
      return parsed.href;
    }
  } catch {
    return url;
  }
  return url;
};
const normalizeGeckoKey = (value: string) => value.trim().toLowerCase();

const getCatalogLogos = (catalog: CoinGeckoCatalog) => {
  const logos: Record<string, string> = {};
  for (const id in catalog.coins) {
    const logoURI = catalog.coins[id].logoURI;
    if (logoURI) logos[id] = normalizeLogoUrl(logoURI);
  }
  return logos;
};

export const compileGeckoLogoList = async (): Promise<Record<string, string>> => {
  return getCatalogLogos(await getCGTokenCatelog());
};

export const compileTokenList = async (): Promise<TokenList> => {
  const catalogPromise = getCGTokenCatelog();
  const externalListsPromise = Promise.allSettled([
    fetchJsonWithTimeout<any>("https://tokens.uniswap.org/", TOKEN_LIST_FETCH_TIMEOUT_MS),
    fetchJsonWithTimeout<any>("https://token-list.sushi.com/", TOKEN_LIST_FETCH_TIMEOUT_MS),
    fetchJsonWithTimeout<any>(
      "https://raw.githubusercontent.com/0xngmi/tokenlists/master/canto.json",
      TOKEN_LIST_FETCH_TIMEOUT_MS,
    ),
  ]);
  const oneInchChainIds = Object.values(oneInchChains);
  const oneInchPromise = Promise.allSettled(
    oneInchChainIds.map((chainId) =>
      fetchJsonWithTimeout<Record<string, any>>(`https://tokens.1inch.io/v1.2/${chainId}`, TOKEN_LIST_FETCH_TIMEOUT_MS),
    ),
  );

  const catalog = await catalogPromise;
  const [[uniList, sushiList, ownList], oneInch] = await Promise.all([externalListsPromise, oneInchPromise]);

  const logoDirectory: { [chain: number]: { [token: string]: string } } = {};
  const geckoPlatformDirectory: NonNullable<TokenList["geckoPlatforms"]> = {};
  const geckoLogoDirectory = getCatalogLogos(catalog);

  const setLogo = (chainId: number, address: string, logoURI: string | undefined) => {
    if (!logoURI || logoURI.startsWith("ipfs://")) return;
    let chainLogos = logoDirectory[chainId];
    if (!chainLogos) {
      chainLogos = {};
      logoDirectory[chainId] = chainLogos;
    }
    if (!chainLogos[address]) {
      // normalize coingecko CDN domain — coin-images.coingecko.com is undocumented
      // and serves stale images, assets.coingecko.com is the official domain per docs
      // https://docs.coingecko.com/reference/coins-id
      chainLogos[address] = normalizeLogoUrl(logoURI);
    }
  };

  if (uniList.status === "fulfilled" && uniList.value?.tokens) {
    for (const token of uniList.value.tokens as Array<{ address: string; logoURI?: string; chainId: number }>) {
      setLogo(token.chainId, token.address.toLowerCase(), token.logoURI);
    }
  }

  if (sushiList.status === "fulfilled" && sushiList.value?.tokens) {
    for (const token of sushiList.value.tokens as Array<{ address: string; logoURI?: string; chainId: number }>) {
      if (!token.logoURI || token.logoURI.startsWith("ipfs://")) continue;
      const uri = token.logoURI.startsWith("https://")
        ? token.logoURI
        : `https://raw.githubusercontent.com/sushiswap/list/master/logos/token-logos/token/${token.logoURI}`;
      setLogo(token.chainId, token.address.toLowerCase(), uri);
    }
  }

  if (ownList.status === "fulfilled" && Array.isArray(ownList.value)) {
    for (const token of ownList.value as Array<{ address: string; logoURI?: string; chainId: number }>) {
      setLogo(token.chainId, token.address.toLowerCase(), token.logoURI);
    }
  }

  for (let i = 0; i < oneInchChainIds.length; i++) {
    const result = oneInch[i];
    if (result.status !== "fulfilled" || !result.value || Array.isArray(result.value)) {
      continue;
    }
    const chainId = oneInchChainIds[i];
    for (const key in result.value) {
      const token = result.value[key] as { address?: string; logoURI?: string } | undefined;
      if (token?.address) {
        setLogo(chainId, token.address.toLowerCase(), token.logoURI);
      }
    }
  }

  for (const id in catalog.coins) {
    const token = catalog.coins[id];
    const platformTokens: NonNullable<TokenList["geckoPlatforms"]>[string] = [];
    const seenPlatforms = new Set<string>();
    for (const chain in token.platforms) {
      const contract = token.platforms[chain];
      const chainId = geckoChainsMap[chain];
      if (!contract || !chainId) continue;
      const address = contract.toLowerCase();
      setLogo(chainId, address, token.logoURI);
      const platformKey = `${chainId}:${address}`;
      if (!seenPlatforms.has(platformKey)) {
        seenPlatforms.add(platformKey);
        platformTokens.push({ chainId, tokenAddress: address });
      }
    }
    if (platformTokens.length) geckoPlatformDirectory[id] = platformTokens;

    setLogo(0, normalizeGeckoKey(token.name), token.logoURI);
  }

  return { tokens: logoDirectory, gecko: geckoLogoDirectory, geckoPlatforms: geckoPlatformDirectory };
};

export default async (res: Response) => {
  try {
    const cached = await getCache(TOKEN_LIST_CACHE_KEY);
    if (cached) {
      const { Body, ContentType } = cached;
      const cacheControl = forEveryIntervalOf(3600);
      res
        .status(200)
        .set({
          "content-type": ContentType,
          "Cache-Control": cacheControl,
          "CDN-Cache-Control": cacheControl,
        })
        .send(Body);
      return;
    }

    const tokenList = await compileTokenList();
    const payload = JSON.stringify(tokenList);

    // convert the payload to a node.js buffer then put into cache using the setCache function
    const buffer = Buffer.from(payload);
    await setCache(
      {
        Key: TOKEN_LIST_CACHE_KEY,
        Body: buffer,
        ContentType: "application/json",
      },
      ttlForEveryIntervalOf(3600),
    );

    const cacheControl = forEveryIntervalOf(3600);
    res
      .status(200)
      .set({
        "content-type": "application/json",
        "Cache-Control": cacheControl,
        "CDN-Cache-Control": cacheControl,
      })
      .send(payload);
    return;
  } catch (error: unknown) {
    console.error(`[error] [token-list]`);
    console.error(error);
    res
      .status(500)
      .set({
        "content-type": "application/json",
        "Cache-Control": "max-age=60, must-revalidate",
        "CDN-Cache-Control": "max-age=60, must-revalidate",
      })
      .send(JSON.stringify({ tokens: {} }));
    return;
  }
};
