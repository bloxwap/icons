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
let getCacheMock = async () => null;
let setCacheMock = async () => true;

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
    if (request === "../utils/cache-client") {
      return {
        getCache: (...args) => getCacheMock(...args),
        setCache: (...args) => setCacheMock(...args),
      };
    }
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

function createMockResponse() {
  const res = {
    statusCode: 0,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    set(headers) {
      this.headers = headers;
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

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
  }
});

test("rejects missing or old catalog without legacy endpoint fallback", async () => {
  for (const catalog of [{}, { schemaVersion: 1, coins: {} }, { schemaVersion: 2 }]) {
    currentCatalog = catalog;
    await assert.rejects(getCGTokenCatelog(), /catalog schema 2/);
    await assert.rejects(tokenListModule.compileTokenList(), /catalog schema 2/);
    await assert.rejects(tokenListModule.compileGeckoLogoList(), /catalog schema 2/);
  }
});

test("token-list route serves cache hits, populates cache on misses, and returns 500 on failures", async () => {
  const cachedPayload = Buffer.from('{"tokens":{"1":{"0x1":"https://example.com/1.png"}}}');
  getCacheMock = async key => {
    assert.equal(key, tokenListModule.TOKEN_LIST_CACHE_KEY);
    return { Body: cachedPayload, ContentType: "application/json" };
  };
  const hitRes = createMockResponse();
  await tokenListModule.default(hitRes);
  assert.equal(hitRes.statusCode, 200);
  assert.equal(hitRes.body, cachedPayload);
  assert.equal(hitRes.headers["Cache-Control"], hitRes.headers["CDN-Cache-Control"]);

  // Cache miss compiles, writes to cache, and returns 200
  let cachedWrite = null;
  getCacheMock = async () => null;
  setCacheMock = async (payload, ttl) => {
    cachedWrite = { payload, ttl };
    return true;
  };
  currentCatalog = {
    schemaVersion: 2,
    generatedAt: 3,
    coins: { eth: { name: "Ethereum", symbol: "ETH", logoURI: "https://assets.coingecko.com/eth.png", platforms: {} } },
  };
  fetchJsonMock = async () => ({});
  const missRes = createMockResponse();
  await tokenListModule.default(missRes);
  assert.equal(missRes.statusCode, 200);
  assert.equal(cachedWrite.payload.Key, tokenListModule.TOKEN_LIST_CACHE_KEY);
  assert.equal(cachedWrite.payload.ContentType, "application/json");
  assert(cachedWrite.ttl > 0 && cachedWrite.ttl <= 3600);
  assert.equal(JSON.parse(missRes.body).gecko.eth, "https://assets.coingecko.com/eth.png");

  // Error path returns 500
  getCacheMock = async () => {
    throw new Error("redis offline");
  };
  const errRes = createMockResponse();
  const origError = console.error;
  console.error = () => {};
  try {
    await tokenListModule.default(errRes);
  } finally {
    console.error = origError;
  }
  assert.equal(errRes.statusCode, 500);
  assert.equal(errRes.body, JSON.stringify({ tokens: {} }));
  assert.equal(errRes.headers["Cache-Control"], "max-age=60, must-revalidate");
});

test("cache-control helpers compute interval TTLs and export standard headers", () => {
  const ttl = cacheControl.ttlForEveryIntervalOf(3600);
  assert(ttl > 0 && ttl <= 3600);
  assert.match(cacheControl.forEveryIntervalOf(3600), /^public, max-age=\d+$/);
  assert.equal(cacheControl.MAX_AGE_1_YEAR, "public, max-age=31536000");
  assert.equal(cacheControl.MAX_AGE_10_MINUTES, "public, max-age=600");
  assert.equal(cacheControl.MAX_AGE_4_HOURS, "public, max-age=14400");
});
