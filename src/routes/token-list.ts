import { getCGTokenCatelog, CoinGeckoCatalog } from "../utils/token-catalog";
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

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const getCatalogLogos = (catalog: CoinGeckoCatalog) => {
  const logos: Record<string, string> = Object.create(null);
  for (const [id, coin] of Object.entries(catalog.coins)) {
    if (FORBIDDEN_KEYS.has(id) || !coin || typeof coin !== "object") continue;
    const logoURI = coin.logoURI;
    if (typeof logoURI === "string" && logoURI.length > 0) {
      logos[id] = normalizeLogoUrl(logoURI);
    }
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

  const logoDirectory: { [chain: number]: { [token: string]: string } } = Object.create(null);
  const geckoPlatformDirectory: NonNullable<TokenList["geckoPlatforms"]> = Object.create(null);
  const geckoLogoDirectory = getCatalogLogos(catalog);

  const setLogo = (chainId: unknown, address: unknown, logoURI: unknown) => {
    if (
      typeof chainId !== "number" ||
      !Number.isSafeInteger(chainId) ||
      chainId < 0 ||
      typeof address !== "string" ||
      address.length === 0 ||
      FORBIDDEN_KEYS.has(address) ||
      typeof logoURI !== "string" ||
      logoURI.length === 0 ||
      logoURI.startsWith("ipfs://")
    ) {
      return;
    }
    let chainLogos = logoDirectory[chainId];
    if (!chainLogos) {
      chainLogos = Object.create(null);
      logoDirectory[chainId] = chainLogos;
    }
    if (!Object.hasOwn(chainLogos, address)) {
      // normalize coingecko CDN domain — coin-images.coingecko.com is undocumented
      // and serves stale images, assets.coingecko.com is the official domain per docs
      // https://docs.coingecko.com/reference/coins-id
      chainLogos[address] = normalizeLogoUrl(logoURI);
    }
  };

  if (uniList.status === "fulfilled" && Array.isArray(uniList.value?.tokens)) {
    for (const token of uniList.value.tokens as Array<{ address?: unknown; logoURI?: unknown; chainId?: unknown }>) {
      if (!token || typeof token !== "object" || typeof token.address !== "string") continue;
      setLogo(token.chainId, token.address.toLowerCase(), token.logoURI);
    }
  }

  if (sushiList.status === "fulfilled" && Array.isArray(sushiList.value?.tokens)) {
    for (const token of sushiList.value.tokens as Array<{ address?: unknown; logoURI?: unknown; chainId?: unknown }>) {
      if (
        !token ||
        typeof token !== "object" ||
        typeof token.address !== "string" ||
        typeof token.logoURI !== "string" ||
        token.logoURI.length === 0 ||
        token.logoURI.startsWith("ipfs://")
      ) {
        continue;
      }
      const uri = token.logoURI.startsWith("https://")
        ? token.logoURI
        : `https://raw.githubusercontent.com/sushiswap/list/master/logos/token-logos/token/${token.logoURI}`;
      setLogo(token.chainId, token.address.toLowerCase(), uri);
    }
  }

  if (ownList.status === "fulfilled" && Array.isArray(ownList.value)) {
    for (const token of ownList.value as Array<{ address?: unknown; logoURI?: unknown; chainId?: unknown }>) {
      if (!token || typeof token !== "object" || typeof token.address !== "string") continue;
      setLogo(token.chainId, token.address.toLowerCase(), token.logoURI);
    }
  }

  for (let i = 0; i < oneInchChainIds.length; i++) {
    const result = oneInch[i];
    if (result.status !== "fulfilled" || !result.value || typeof result.value !== "object" || Array.isArray(result.value)) {
      continue;
    }
    const chainId = oneInchChainIds[i];
    for (const [, rawToken] of Object.entries(result.value)) {
      const token = rawToken as { address?: unknown; logoURI?: unknown } | undefined;
      if (token && typeof token === "object" && typeof token.address === "string") {
        setLogo(chainId, token.address.toLowerCase(), token.logoURI);
      }
    }
  }

  for (const [id, token] of Object.entries(catalog.coins)) {
    if (FORBIDDEN_KEYS.has(id) || !token || typeof token !== "object") continue;
    const platformTokens: NonNullable<TokenList["geckoPlatforms"]>[string] = [];
    const seenPlatforms = new Set<string>();
    if (token.platforms && typeof token.platforms === "object" && !Array.isArray(token.platforms)) {
      for (const [chain, contract] of Object.entries(token.platforms)) {
        if (typeof contract !== "string" || !contract || !Object.hasOwn(geckoChainsMap, chain)) continue;
        const chainId = geckoChainsMap[chain];
        const address = contract.toLowerCase();
        setLogo(chainId, address, token.logoURI);
        const platformKey = `${chainId}:${address}`;
        if (!seenPlatforms.has(platformKey)) {
          seenPlatforms.add(platformKey);
          platformTokens.push({ chainId, tokenAddress: address });
        }
      }
    }
    if (platformTokens.length) geckoPlatformDirectory[id] = platformTokens;

    if (typeof token.name === "string") {
      setLogo(0, normalizeGeckoKey(token.name), token.logoURI);
    }
  }

  return { tokens: logoDirectory, gecko: geckoLogoDirectory, geckoPlatforms: geckoPlatformDirectory };
};
