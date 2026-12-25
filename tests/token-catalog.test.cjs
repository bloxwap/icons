const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

const distRoot = path.join(__dirname, "..", "dist");
const tokenCatalogPath = path.join(distRoot, "utils", "token-catalog.js");
const tokenListPath = path.join(distRoot, "routes", "token-list.js");
const cacheControlPath = path.join(distRoot, "utils", "cache-control-helper.js");

let currentCatalog = { schemaVersion: 2, generatedAt: 0, coins: {} };
let fetchJsonMock = async () => ({});

const originalLoad = Module._load;
Module._load = function mockedLoad(request, parent, isMain) {
  if (request === "@defillama/sdk") {
    return {
      cache: {
        readCache: async (key, options) => {
          assert.equal(key, "tokenlist/coingecko-catalog-v2.json");
          assert.equal(options.readFromR2Cache, true);
          return currentCatalog;
        },
      },
    };
  }
  if (parent && parent.filename === tokenListPath) {
    if (request === "../utils/async-timeout") {
      return {
        fetchJsonWithTimeout: (...args) => fetchJsonMock(...args),
      };
    }
  }
  return originalLoad.apply(this, arguments);
};

const { getCGTokenCatelog } = require(tokenCatalogPath);
const tokenListModule = require(tokenListPath);
const cacheControl = require(cacheControlPath);

Module._load = originalLoad;

test("uses exact IDs for tokens sharing a logo and retains platform icons without logos", async () => {
  currentCatalog = {
    schemaVersion: 2,
    generatedAt: 1,
    coins: {
      first: { name: "First", symbol: "FST", logoURI: "https://coin-images.coingecko.com/shared.png", platforms: { ethereum: "0xAA", unknown: "0x00" } },
      second: { name: "Second", symbol: "SND", logoURI: "https://coin-images.coingecko.com/shared.png", platforms: { base: "0xBB" } },
      noLogo: { name: "No Logo", symbol: "NLG", platforms: { ethereum: "0xCC", base: null } },
      noPlatforms: { name: "No Platforms", symbol: "NPL", logoURI: "https://assets.coingecko.com/npl.png", platforms: {} },
    },
  };
  fetchJsonMock = async url => {
    assert(!url.includes("tokenlist/"));
    return {};
  };

  const result = await tokenListModule.compileTokenList();
  assert.equal(result.geckoPlatforms.first.length, 1);
  assert.equal(result.geckoPlatforms.first[0].tokenAddress, "0xaa");
  assert.equal(result.geckoPlatforms.second[0].chainId, 8453);
  assert.equal(result.geckoPlatforms.noLogo[0].tokenAddress, "0xcc");
  assert.equal(result.geckoPlatforms.noPlatforms, undefined);
  assert.equal(result.tokens[0].first, "https://assets.coingecko.com/shared.png");
  assert.equal((await tokenListModule.compileGeckoLogoList()).first, result.gecko.first);
});

test("compiles Uniswap, SushiSwap, Canto, 1inch, and CoinGecko sources with normalization and deduplication", async () => {
  currentCatalog = {
    schemaVersion: 2,
    generatedAt: 2,
    coins: {
      dup: {
        name: "DupCoin",
        symbol: "DUP",
        logoURI: "https://coin-images.coingecko.com/dup.png",
        platforms: { ethereum: "0xDD" },
      },
    },
  };

  // Also test duplicate platform deduplication when two chain keys map to the same chainId
  tokenListModule.geckoChainsMap["ethereum-alias"] = 1;
  currentCatalog.coins.dup.platforms["ethereum-alias"] = "0xdd";

  fetchJsonMock = async url => {
    if (url === "https://tokens.uniswap.org/") {
      return {
        tokens: [
          { chainId: 1, address: "0xUni1", logoURI: "https://coin-images.coingecko.com/uni.png" },
          { chainId: 1, address: "0xUni1", logoURI: "https://ignored.example/dup.png" },
          { chainId: 1, address: "0xSpoofSub", logoURI: "https://coin-images.coingecko.com.attacker.com/x.png" },
          { chainId: 1, address: "0xSpoofQuery", logoURI: "https://attacker.com/?coin-images.coingecko.com" },
          { chainId: 1, address: "0xInvalidUrl", logoURI: "not-a-valid-url" },
          { chainId: 1, address: "0xIpfs", logoURI: "ipfs://QmHash" },
          { chainId: 1, address: "0xNoLogo" },
        ],
      };
    }
    if (url === "https://token-list.sushi.com/") {
      return {
        tokens: [
          { chainId: 1, address: "0xSushiRel", logoURI: "sushi.png" },
          { chainId: 1, address: "0xSushiAbs", logoURI: "https://cdn.sushi.com/abs.png" },
          { chainId: 1, address: "0xSushiIpfs", logoURI: "ipfs://skip" },
          { chainId: 1, address: "0xSushiNone" },
        ],
      };
    }
    if (url.includes("canto.json")) {
      return [{ chainId: 7700, address: "0xCanto", logoURI: "https://canto.example/logo.png" }];
    }
    if (url.endsWith("/1")) {
      return {
        a: { address: "0x1inch", logoURI: "https://1inch.example/a.png" },
        b: { logoURI: "https://1inch.example/missing-addr.png" },
      };
    }
    if (url.endsWith("/56")) {
      return [];
    }
    throw new Error("simulated network failure");
  };

  try {
    const result = await tokenListModule.compileTokenList();
    assert.equal(result.tokens[1]["0xuni1"], "https://assets.coingecko.com/uni.png");
    assert.equal(result.tokens[1]["0xspoofsub"], "https://coin-images.coingecko.com.attacker.com/x.png");
    assert.equal(result.tokens[1]["0xspoofquery"], "https://attacker.com/?coin-images.coingecko.com");
    assert.equal(result.tokens[1]["0xinvalidurl"], "not-a-valid-url");
    assert.equal(result.tokens[1]["0xipfs"], undefined);
    assert.equal(
      result.tokens[1]["0xsushirel"],
      "https://raw.githubusercontent.com/sushiswap/list/master/logos/token-logos/token/sushi.png",
    );
    assert.equal(result.tokens[1]["0xsushiabs"], "https://cdn.sushi.com/abs.png");
    assert.equal(result.tokens[7700]["0xcanto"], "https://canto.example/logo.png");
    assert.equal(result.tokens[1]["0x1inch"], "https://1inch.example/a.png");
    assert.equal(result.geckoPlatforms.dup.length, 1);
  } finally {
    delete tokenListModule.geckoChainsMap["ethereum-alias"];
    fetchJsonMock = async () => ({});
  }
});

test("rejects missing or old catalog without legacy endpoint fallback", async () => {
  for (const catalog of [null, undefined, {}, { schemaVersion: 1, coins: {} }, { schemaVersion: 2 }, { schemaVersion: 2, coins: [] }, { schemaVersion: 2, coins: "bad" }]) {
    currentCatalog = catalog;
    await assert.rejects(getCGTokenCatelog(), err => !(err instanceof TypeError) && /catalog schema 2/.test(err.message));
    await assert.rejects(tokenListModule.compileTokenList(), /catalog schema 2/);
    await assert.rejects(tokenListModule.compileGeckoLogoList(), /catalog schema 2/);
  }
});

test("compileTokenList prevents prototype pollution, prototype-chain chainId lookup, and malformed upstream crashes", async () => {
  currentCatalog = {
    schemaVersion: 2,
    generatedAt: 3,
    coins: {
      __proto__: { name: "Proto", symbol: "P", logoURI: "https://assets.coingecko.com/p.png", platforms: { ethereum: "0x1" } },
      badCoin: null,
      c1: {
        name: "Coin1",
        symbol: "C1",
        logoURI: "https://assets.coingecko.com/c1.png",
        platforms: { toString: "0xabc", constructor: "0xdef", ethereum: 123 },
      },
      c2: {
        name: 123,
        symbol: "C2",
        logoURI: 999,
        platforms: [],
      },
    },
  };
  fetchJsonMock = async url => {
    if (url === "https://tokens.uniswap.org/") {
      return {
        tokens: [
          null,
          { chainId: "__proto__", address: "pollutedKey", logoURI: "https://assets.coingecko.com/evil.png" },
          { chainId: "constructor", address: "polluted2", logoURI: "https://assets.coingecko.com/evil.png" },
          { chainId: -1, address: "0xneg", logoURI: "https://assets.coingecko.com/neg.png" },
          { chainId: 1.5, address: "0xfloat", logoURI: "https://assets.coingecko.com/float.png" },
          { chainId: 1e25, address: "0xunsafe", logoURI: "https://assets.coingecko.com/unsafe.png" },
          { chainId: 1, address: "__proto__", logoURI: "https://assets.coingecko.com/proto.png" },
          { chainId: 1, address: "constructor", logoURI: "https://assets.coingecko.com/ctor.png" },
          { chainId: 1, address: "0x1", logoURI: 12345 },
          { chainId: 1, address: 999, logoURI: "https://assets.coingecko.com/good.png" },
          { chainId: 1, address: "0xValid", logoURI: "https://assets.coingecko.com/valid.png" },
        ],
      };
    }
    if (url === "https://token-list.sushi.com/") {
      return {
        tokens: [
          null,
          { chainId: 1, address: 42, logoURI: "a.png" },
          { chainId: 1, address: "0xbad", logoURI: 123 },
        ],
      };
    }
    if (url.includes("canto.json")) {
      return [null, { chainId: 7700, address: null, logoURI: "https://canto.example/a.png" }];
    }
    if (url.endsWith("/1")) {
      return {
        bad: null,
        badAddr: { address: 123, logoURI: "https://1inch.example/x.png" },
      };
    }
    return {};
  };

  const result = await tokenListModule.compileTokenList();
  assert.equal(({}).pollutedkey, undefined);
  assert.equal(({}).polluted2, undefined);
  assert.equal(Object.getPrototypeOf(result.tokens), null);
  assert.equal(Object.getPrototypeOf(result.gecko), null);
  assert.equal(Object.getPrototypeOf(result.geckoPlatforms), null);
  assert.equal(result.tokens[1]["0xvalid"], "https://assets.coingecko.com/valid.png");
  assert.equal(result.tokens[1]["__proto__"], undefined);
  assert.equal(result.tokens[1]["constructor"], undefined);
  assert.equal(result.geckoPlatforms.c1, undefined);
  assert.equal(result.geckoPlatforms.c2, undefined);
  assert.equal(result.gecko.c1, "https://assets.coingecko.com/c1.png");
  assert.equal(result.gecko.c2, undefined);
  fetchJsonMock = async () => ({});
});

test("cache-control helpers compute interval TTLs, reject invalid intervals, and export standard headers", () => {
  const ttl = cacheControl.ttlForEveryIntervalOf(3600);
  assert(Number.isInteger(ttl) && ttl >= 1 && ttl <= 3600);
  const floored = cacheControl.ttlForEveryIntervalOf(10.7);
  assert(Number.isInteger(floored) && floored >= 1 && floored <= 10);
  for (const invalid of [0, -10, 0.5, 2_147_483_648, 1e25, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "3600"]) {
    assert.throws(() => cacheControl.ttlForEveryIntervalOf(invalid), RangeError, `expected RangeError for ${String(invalid)}`);
  }
  assert.equal(cacheControl.MAX_AGE_1_YEAR, "public, max-age=31536000");
  assert.equal(cacheControl.MAX_AGE_10_MINUTES, "public, max-age=600");
  assert.equal(cacheControl.MAX_AGE_4_HOURS, "public, max-age=14400");
});
