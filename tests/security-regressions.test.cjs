const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const sharp = require("sharp");

const distRoot = path.join(__dirname, "..", "dist");
const appPath = path.join(distRoot, "app.js");
const cacheClientPath = path.join(distRoot, "utils", "cache-client.js");
const imageResizePath = path.join(distRoot, "utils", "image-resize.js");
const tokensPath = path.join(distRoot, "routes", "icons", "tokens.js");
const fetchAndStorePath = path.join(distRoot, "routes", "icons", "fetch-and-store-tokens.js");

const redisStore = new Map();
const redisSetCalls = [];
const s3Store = new Map();
let redisOptions = null;
let redisErrorListener = null;
let redisSetError = null;
let redisGetError = null;
let redisDelError = null;
let fetchBufferMock = null;
let s3ExistsMock = async key => s3Store.has(key);
let s3SaveMock = async ({ Key, Body, ContentType }) => {
  s3Store.set(Key, { Body, ContentType });
  return true;
};
let s3GetMock = async key => s3Store.get(key) ?? null;
let s3DeleteMock = async key => {
  s3Store.delete(key);
  return true;
};
let tokenListMock = { tokens: {}, gecko: {}, geckoPlatforms: {} };
let compileTokenListOverride = null;
let geckoLogoListMock = {};
let compileGeckoLogoListOverride = null;

const resetSharedMocks = () => {
  redisSetError = null;
  redisGetError = null;
  redisDelError = null;
  fetchBufferMock = null;
  s3ExistsMock = async key => s3Store.has(key);
  s3SaveMock = async ({ Key, Body, ContentType }) => {
    s3Store.set(Key, { Body, ContentType });
    return true;
  };
  s3GetMock = async key => s3Store.get(key) ?? null;
  s3DeleteMock = async key => {
    s3Store.delete(key);
    return true;
  };
  tokenListMock = { tokens: {}, gecko: {}, geckoPlatforms: {} };
  compileTokenListOverride = null;
  geckoLogoListMock = {};
  compileGeckoLogoListOverride = null;
};

class MockRedis {
  constructor(_url, options) {
    redisOptions = options;
  }
  on(event, listener) {
    if (event === "error") redisErrorListener = listener;
  }
  async set(key, value, exFlag, ttl) {
    if (redisSetError) throw redisSetError;
    redisSetCalls.push({ key, exFlag, ttl });
    redisStore.set(key, value);
    return "OK";
  }
  async get(key) {
    if (redisGetError) throw redisGetError;
    return redisStore.get(key) ?? null;
  }
  async del(...keys) {
    if (redisDelError) throw redisDelError;
    for (const k of keys) redisStore.delete(k);
    return keys.length;
  }
}

const originalLoad = Module._load;
Module._load = function mockedLoad(request, parent, isMain) {
  if (request === "dotenv") return { config: () => ({}) };
  if (request === "ioredis") return { Redis: MockRedis };
  if (request === "@sentry/node") {
    return {
      init: () => {},
      Handlers: {
        requestHandler: () => (_req, _res, next) => next(),
        errorHandler: () => (err, _req, _res, next) => next(err),
      },
    };
  }
  if (request === "@defillama/sdk") {
    return {
      cache: {
        readCache: async () => ({ schemaVersion: 2, generatedAt: 0, coins: {} }),
      },
    };
  }
  if (request === "./s3-client" || request === "../../utils/s3-client") {
    return {
      doesFileExistInS3: key => s3ExistsMock(key),
      saveFileToS3: payload => s3SaveMock(payload),
      getFileFromS3: key => s3GetMock(key),
      deleteFileFromS3: key => s3DeleteMock(key),
    };
  }
  if (parent && parent.filename === fetchAndStorePath && request === "../token-list") {
    return {
      TOKEN_LIST_CACHE_KEY: "token-list-v6",
      compileTokenList: async () => (compileTokenListOverride ? compileTokenListOverride() : tokenListMock),
    };
  }
  if (parent && parent.filename === tokensPath && request === "../token-list") {
    return {
      TOKEN_LIST_CACHE_KEY: "token-list-v6",
      GECKO_LOGO_LIST_CACHE_KEY: "token-gecko-logos-v2",
      compileTokenList: async () => (compileTokenListOverride ? compileTokenListOverride() : tokenListMock),
      compileGeckoLogoList: async () => (compileGeckoLogoListOverride ? compileGeckoLogoListOverride() : geckoLogoListMock),
    };
  }
  if (
    parent &&
    (parent.filename === imageResizePath || parent.filename === fetchAndStorePath) &&
    (request === "./async-timeout" || request === "../../utils/async-timeout")
  ) {
    const real = originalLoad.apply(this, arguments);
    return {
      ...real,
      fetchBufferWithTimeout: (...args) =>
        fetchBufferMock ? fetchBufferMock(...args) : real.fetchBufferWithTimeout(...args),
    };
  }
  return originalLoad.apply(this, arguments);
};

const cacheClient = require(cacheClientPath);
const imageResize = require(imageResizePath);
const tokensRoute = require(tokensPath);
const fetchAndStoreRoute = require(fetchAndStorePath);
const appModule = require(appPath);

Module._load = originalLoad;

function mockRes() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    headersSent: false,
    status(code) {
      this.statusCode = code;
      return this;
    },
    set(headers) {
      Object.assign(this.headers, headers);
      return this;
    },
    send(body) {
      this.body = body;
      this.headersSent = true;
      return this;
    },
    json(body) {
      this.body = body;
      this.headersSent = true;
      return this;
    },
  };
}

test("path traversal and directory probing are blocked across image-resize and tokens routes", async () => {
  // isSafePathSegment rejects traversal, slashes, null bytes, control chars, and encoded traversal
  for (const unsafe of [
    "",
    ".",
    "..",
    "../equities/KR/005930.jpg",
    "..\\equities\\KR\\005930.jpg",
    "foo/bar",
    "foo\\bar",
    "a\0b",
    "a\r\nb",
    "%2e%2e",
    "%2fetc",
    "%5cetc",
    "%00",
    "a".repeat(257),
  ]) {
    assert.equal(imageResize.isSafePathSegment(unsafe), false, `should reject: ${JSON.stringify(unsafe)}`);
  }
  // Legitimate asset names (including spaces and special chars in assets/) are allowed
  for (const safe of ["aave", "rsz_arbitrum nova", "usd%2B", "american-strategic-investment-co."]) {
    assert.equal(imageResize.isSafePathSegment(safe), true, `should allow: ${safe}`);
  }

  // getSrcPath blocks traversal and arbitrary roots, and resolves legitimate assets inside assetsRoot
  assert.equal(imageResize.getSrcPath("../equities/KR/005930.jpg", "assets/protocols"), null);
  assert.equal(imageResize.getSrcPath("nonexistent-icon-xyz", "assets/protocols"), null);
  assert.equal(imageResize.getSrcPath("passwd", "/etc"), null);
  assert.equal(imageResize.getSrcPath("aave", "assets/tokens/../protocols"), path.resolve("assets/protocols/aave.png"));
  assert.equal(imageResize.getSrcPath("aave", "assets/protocols"), path.resolve("assets/protocols/aave.png"));

  // handleImageResize blocks traversal into non-US equities or parent directories with 400
  const travRes = mockRes();
  await imageResize.handleImageResize(
    { params: { category: "protocols", name: "../equities/KR/005930.jpg" }, originalUrl: "/icons/protocols/..%2Fequities%2FKR%2F005930.jpg", url: "/icons/protocols/..%2Fequities%2FKR%2F005930.jpg" },
    travRes,
  );
  assert.equal(travRes.statusCode, 400);

  // handleEquityImageResize blocks non-US country and traversal ticker
  const nonUsRes = mockRes();
  await imageResize.handleEquityImageResize(
    { params: { country: "KR", ticker: "005930" }, originalUrl: "/icons/equities/KR/005930", url: "/icons/equities/KR/005930" },
    nonUsRes,
  );
  assert.equal(nonUsRes.statusCode, 404);

  const badTickerRes = mockRes();
  await imageResize.handleEquityImageResize(
    { params: { country: "US", ticker: "../KR/005930" }, originalUrl: "/icons/equities/US/..%2FKR%2F005930", url: "/icons/equities/US/..%2FKR%2F005930" },
    badTickerRes,
  );
  assert.equal(badTickerRes.statusCode, 400);

  // getImage no longer fetches remote HTTP URLs
  assert.equal(await imageResize.getImage("https://169.254.169.254/latest/meta-data/"), null);
});

test("unbounded Sharp dimensions are rejected and assetDirectoryIndex does not grow on invalid chainIds", async () => {
  const origError = console.error;
  console.error = () => {};
  try {
    // Oversized / invalid w and h dimensions rejected
    for (const query of ["?w=50000", "?h=1025", "?w=0", "?w=-1", "?w=48;h=48", "?w=abc"]) {
      assert.throws(
        () => imageResize.extractParams({ originalUrl: `/icons/protocols/aave${query}` }),
        imageResize.InvalidResizeParamsError,
        `should reject query: ${query}`,
      );
      const res = mockRes();
      await imageResize.handleImageResize(
        { params: { category: "protocols", name: "aave" }, originalUrl: `/icons/protocols/aave${query}`, url: `/icons/protocols/aave${query}` },
        res,
      );
      assert.equal(res.statusCode, 400, `expected 400 for ${query}`);
    }

    // resizeImageBuffer enforces max dimensions & withoutEnlargement
    const tinyPng = await sharp({
      create: { width: 4, height: 4, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } },
    }).png().toBuffer();

    await assert.rejects(
      imageResize.resizeImageBuffer({ width: 2048, height: 64, fit: "contain", format: "png" }, tinyPng),
      imageResize.InvalidResizeParamsError,
    );

    const resizedInside = await imageResize.resizeImageBuffer(
      { width: 512, height: 512, fit: "inside", format: "png" },
      tinyPng,
    );
    const metaInside = await sharp(resizedInside.payload).metadata();
    assert.equal(metaInside.width, 4, "withoutEnlargement prevents upscaling 4px icon to 512px");
    assert.equal(metaInside.height, 4);

    // Repeated invalid / non-existent chainIds never grow assetDirectoryIndex
    const sizeBefore = imageResize.getAssetDirectoryIndexSize();
    for (let i = 0; i < 200; i++) {
      assert.equal(imageResize.hasLocalAsset("0xabc", `assets/tokens/invalid-${i}`), false);
      const res = mockRes();
      await tokensRoute.default(
        { params: { chainId: `..%2Fprotocols-${i}`, tokenAddress: "0xabc" }, originalUrl: `/icons/tokens/bad-${i}/0xabc` },
        res,
      );
      assert.equal(res.statusCode, 400);
    }
    assert.equal(imageResize.getAssetDirectoryIndexSize(), sizeBefore, "assetDirectoryIndex must stay bounded");
  } finally {
    console.error = origError;
  }
});

test("cache keys prevent collisions/flooding and setCache always enforces TTL", async () => {
  // Path vs query delimiter collision prevention (aave?v3 vs aave-v3)
  const keyAaveWithExtra = imageResize.getCacheKey({ originalUrl: "/icons/protocols/aave?v3&w=48&h=48" });
  const keyAaveV3 = imageResize.getCacheKey({ originalUrl: "/icons/protocols/aave-v3?w=48&h=48" });
  assert.notEqual(keyAaveWithExtra, keyAaveV3);

  // Semicolon query delimiter smuggling rejected
  const origErr = console.error;
  console.error = () => {};
  try {
    assert.equal(imageResize.getCacheKey({ originalUrl: "/icons/protocols/aave?w=48;h=48;format=png" }), null);
  } finally {
    console.error = origErr;
  }

  // Unrecognized query parameters are dropped & order-independent (prevents cache-busting flooding)
  const keyClean = imageResize.getCacheKey({ originalUrl: "/icons/protocols/aave?w=48&h=48&format=png" });
  const keyBust = imageResize.getCacheKey({ originalUrl: "/icons/protocols/aave?format=png&bust=9999&h=48&w=48" });
  assert.equal(keyClean, keyBust);

  // getCacheKeyFromUrl matches getCacheKey so /purge targets exact rendered keys
  const purgeKey = imageResize.getCacheKeyFromUrl("https://icons.llamao.fi/icons/protocols/aave?w=48&h=48&format=png");
  assert.equal(purgeKey, keyClean);

  // setCache always enforces an EX TTL even when omitted
  redisSetCalls.length = 0;
  await cacheClient.setCache({ Key: "test:ttl", Body: Buffer.from("abc"), ContentType: "image/png" });
  assert.equal(redisSetCalls.length, 1);
  assert.equal(redisSetCalls[0].exFlag, "EX");
  assert.equal(redisSetCalls[0].ttl, cacheClient.DEFAULT_CACHE_TTL_SECONDS);
});

test("tokensHandler rejects non-canonical chainIds and normalizes S3/Redis keys", async () => {
  for (const badChainId of ["01", "001", "1.0", "1e0", "+1", "0x1", "-1", "../protocols", "123456789012345678901"]) {
    const res = mockRes();
    await tokensRoute.default(
      { params: { chainId: badChainId, tokenAddress: "0x0000000000000000000000000000000000000001" }, originalUrl: `/icons/tokens/${badChainId}/0xabc` },
      res,
    );
    assert.equal(res.statusCode, 400, `expected 400 for chainId ${badChainId}`);
  }

  // Mixed-case tokenAddress stores and retrieves under canonical lowercase S3 key
  redisStore.clear();
  s3Store.clear();
  const samplePng = await sharp({
    create: { width: 8, height: 8, channels: 4, background: { r: 0, g: 128, b: 255, alpha: 1 } },
  }).png().toBuffer();

  tokenListMock = {
    tokens: { 1: { "0x000000000000000000000000000000000000abcd": "https://assets.coingecko.com/coins/images/usdc.png" } },
    gecko: {},
    geckoPlatforms: {},
  };
  fetchBufferMock = async () => ({
    ok: true,
    status: 200,
    contentType: "image/png",
    responseUrl: "https://assets.coingecko.com/coins/images/usdc.png",
    buffer: samplePng,
  });

  try {
    const res = mockRes();
    await tokensRoute.default(
      {
        params: { chainId: "1", tokenAddress: "0x000000000000000000000000000000000000AbCd" },
        originalUrl: "/icons/tokens/1/0x000000000000000000000000000000000000AbCd?bust=123",
      },
      res,
    );
    assert.equal(res.statusCode, 200);
    assert(s3Store.has("token/1/0x000000000000000000000000000000000000abcd"));
    assert(!s3Store.has("token/1/0x000000000000000000000000000000000000AbCd"));
  } finally {
    fetchBufferMock = null;
  }
});

test("fetch-and-store-tokens fails closed without ADMIN_AUTH, enforces exact CoinGecko host, and rejects SVG payloads", async () => {
  const origAdmin = process.env.ADMIN_AUTH;
  const origLog = console.log;
  console.log = () => {};
  try {
    delete process.env.ADMIN_AUTH;
    const unconfiguredRes = mockRes();
    await fetchAndStoreRoute.default({ headers: { authorization: "Llama undefined" } }, unconfiguredRes);
    assert.equal(unconfiguredRes.statusCode, 503);

    process.env.ADMIN_AUTH = "real-secret";
    const badAuthRes = mockRes();
    await fetchAndStoreRoute.default({ headers: { authorization: "Llama wrong" } }, badAuthRes);
    assert.equal(badAuthRes.statusCode, 403);

    redisStore.clear();
    s3Store.clear();
    const validPng = await sharp({
      create: { width: 8, height: 8, channels: 4, background: { r: 10, g: 200, b: 50, alpha: 1 } },
    }).png().toBuffer();

    const fetchedUrls = [];
    tokenListMock = {
      tokens: {
        1: {
          "0xbad1": "https://assets.coingecko.com.attacker.com/evil.png",
          "0xbad2": "https://assets.coingecko.com@169.254.169.254/latest/meta-data",
          "0xsvg": "https://assets.coingecko.com/coins/images/svg.svg",
          "0xgood": "https://assets.coingecko.com/coins/images/1/thumb/btc.png",
        },
      },
      gecko: {
        evil: "https://assets.coingecko.com.attacker.com/evil.png",
      },
    };
    fetchBufferMock = async url => {
      fetchedUrls.push(url);
      if (url.endsWith("svg.svg")) {
        return {
          ok: true,
          status: 200,
          contentType: "image/svg+xml",
          responseUrl: url,
          buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
        };
      }
      return {
        ok: true,
        status: 200,
        contentType: "image/svg+xml", // intentionally lied upstream header; server must derive image/png from Sharp
        responseUrl: url,
        buffer: validPng,
      };
    };

    const okRes = mockRes();
    await fetchAndStoreRoute.default({ headers: { authorization: "Llama real-secret" } }, okRes);
    assert.equal(okRes.statusCode, 200);
    assert.deepEqual(fetchedUrls, [
      "https://assets.coingecko.com/coins/images/svg.svg",
      "https://assets.coingecko.com/coins/images/1/large/btc.png",
    ]);
    assert(!s3Store.has("token/1/0xbad1"));
    assert(!s3Store.has("token/1/0xbad2"));
    assert(!s3Store.has("token/1/0xsvg"), "SVG payloads must be rejected");
    assert.equal(s3Store.get("token/1/0xgood")?.ContentType, "image/png");
  } finally {
    fetchBufferMock = null;
    console.log = origLog;
    if (origAdmin === undefined) delete process.env.ADMIN_AUTH;
    else process.env.ADMIN_AUTH = origAdmin;
  }
});

test("tainted format strings in image-resize error logs use static format strings", async () => {
  const origError = console.error;
  const calls = [];
  console.error = (...args) => calls.push(args);
  try {
    assert.equal(imageResize.getCacheKey({ originalUrl: "/icons/protocols/%E0%A4%A?%j" }), null);
    assert.equal(calls[0][0], "[error] [getCacheKey] %s");
    assert(calls[0][2] instanceof Error);

    calls.length = 0;
    assert.equal(imageResize.getCacheKeyFromUrl("http://[::1/%j"), null);
    assert.equal(calls[0][0], "[error] [getCacheKeyFromUrl] %s");
    assert(calls[0][2] instanceof Error);
  } finally {
    console.error = origError;
  }
});

test("admin routes (/purge and /fetch-and-store-tokens) enforce express-rate-limit middleware and standard headers", async () => {
  const origLog = console.log;
  const origError = console.error;
  const origAdmin = process.env.ADMIN_AUTH;
  console.log = () => {};
  console.error = () => {};
  delete process.env.ADMIN_AUTH;

  const server = await new Promise((resolve, reject) => {
    const srv = appModule.app.listen(0, "127.0.0.1", () => resolve(srv));
    srv.on("error", reject);
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // Verify adminRateLimiter middleware is wired ahead of both admin POST handlers
    const routes = appModule.app._router.stack.filter(layer => layer.route);
    for (const adminPath of ["/purge", "/fetch-and-store-tokens"]) {
      const routeLayer = routes.find(layer => layer.route.path === adminPath && layer.route.methods.post);
      assert(routeLayer, `expected POST route for ${adminPath}`);
      const handlers = routeLayer.route.stack.map(s => s.handle);
      assert.equal(handlers[0], appModule.adminRateLimiter, `${adminPath} must run adminRateLimiter first`);
    }

    // Verify live HTTP responses emit standard RateLimit-* headers and omit legacy X-RateLimit-* headers
    const purgeRes = await fetch(`${baseUrl}/purge`, { method: "POST" });
    assert.equal(purgeRes.status, 503);
    assert.equal(purgeRes.headers.get("ratelimit-limit"), "30");
    assert.equal(purgeRes.headers.get("ratelimit-remaining"), "29");
    assert(purgeRes.headers.get("ratelimit-reset") !== null);
    assert.equal(purgeRes.headers.get("x-ratelimit-limit"), null);

    const fetchRes = await fetch(`${baseUrl}/fetch-and-store-tokens`, { method: "POST" });
    assert.equal(fetchRes.status, 503);
    assert.equal(fetchRes.headers.get("ratelimit-limit"), "30");
    assert.equal(fetchRes.headers.get("ratelimit-remaining"), "28");
    assert.equal(fetchRes.headers.get("x-ratelimit-limit"), null);

    // Exhaust the remaining 28 requests in the 60s window and confirm the 31st request is blocked with 429
    for (let i = 0; i < 28; i++) {
      const r = await fetch(`${baseUrl}/purge`, { method: "POST" });
      assert.equal(r.status, 503);
    }
    const limitedRes = await fetch(`${baseUrl}/fetch-and-store-tokens`, { method: "POST" });
    assert.equal(limitedRes.status, 429);
    assert.equal(limitedRes.headers.get("ratelimit-remaining"), "0");

    // Malformed JSON returns plain-text 400 BAD REQUEST instead of HTML SyntaxError stack trace
    await appModule.adminRateLimiter.resetKey("127.0.0.1");
    const badJsonRes = await fetch(`${baseUrl}/purge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{bad json",
    });
    const badJsonBody = await badJsonRes.text();
    assert.equal(badJsonRes.status, 400);
    assert.equal(badJsonBody, "BAD REQUEST");
    assert(!badJsonBody.includes("<pre>") && !badJsonBody.includes("SyntaxError"));
  } finally {
    await new Promise(resolve => server.close(resolve));
    await appModule.adminRateLimiter.resetKey("127.0.0.1");
    console.log = origLog;
    console.error = origError;
    if (origAdmin === undefined) delete process.env.ADMIN_AUTH;
    else process.env.ADMIN_AUTH = origAdmin;
  }
});

test("animated GIFs with <60 frames and >60 frames resize cleanly without bad page number errors", async () => {
  redisStore.clear();

  // Committed meme GIFs: cute.gif (2 frames) and goodnight.gif (17 frames, 1023x1023 clamped to 16 frames by pixel cap)
  for (const [name, expectedPages] of [["cute", 2], ["goodnight", 16]]) {
    const res = mockRes();
    await imageResize.handleImageResize(
      {
        params: { category: "memes", name },
        originalUrl: `/icons/memes/${name}?w=48&h=48`,
        url: `/icons/memes/${name}?w=48&h=48`,
      },
      res,
    );
    assert.equal(res.statusCode, 200, `expected 200 for memes/${name}`);
    assert.equal(res.headers["Content-Type"], "image/gif");
    const meta = await sharp(res.body, { animated: true }).metadata();
    assert.equal(meta.format, "gif");
    assert.equal(meta.pages, expectedPages);
    assert.equal(meta.width, 48);
  }

  // 1-frame GIF and 70-frame GIF via resizeImageBuffer & direct sharp instance via resizeImage
  const gif1 = await sharp({
    create: { width: 10, height: 10, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } },
  }).gif().toBuffer();
  const out1 = await imageResize.resizeImageBuffer({ width: 8, height: 8, fit: "contain", format: "webp" }, gif1);
  assert.equal(out1.contentType, "image/gif");

  const outDirect = await imageResize.resizeImage({ width: 8, height: 8, fit: "contain", format: "webp" }, sharp(gif1));
  assert.equal(outDirect.contentType, "image/gif");

  const raw70 = Buffer.alloc(8 * 8 * 70 * 4);
  for (let p = 0; p < 70; p++) {
    for (let i = 0; i < 64; i++) {
      const o = (p * 64 + i) * 4;
      raw70[o] = (p * 3) % 256;
      raw70[o + 1] = (p * 7) % 256;
      raw70[o + 2] = 200;
      raw70[o + 3] = 255;
    }
  }
  const gif70 = await sharp(raw70, { raw: { width: 8, height: 8 * 70, channels: 4, pageHeight: 8 } })
    .gif({ delay: Array(70).fill(50) })
    .toBuffer();
  const out70 = await imageResize.resizeImageBuffer({ width: 8, height: 8, fit: "contain", format: "webp" }, gif70);
  const meta70 = await sharp(out70.payload, { animated: true }).metadata();
  assert.equal(meta70.pages, 60);

  // Direct API defensive validation (null params, invalid fit/format, non-string assetsRoot, trailing-dot blacklist)
  await assert.rejects(imageResize.resizeImageBuffer(null, gif1), imageResize.InvalidResizeParamsError);
  await assert.rejects(
    imageResize.resizeImageBuffer({ width: 8, height: 8, fit: "invalid", format: "webp" }, gif1),
    imageResize.InvalidResizeParamsError,
  );
  await assert.rejects(
    imageResize.resizeImageBuffer({ width: 8, height: 8, fit: "contain", format: "gif" }, gif1),
    imageResize.InvalidResizeParamsError,
  );
  assert.equal(imageResize.hasLocalAsset("aave", null), false);
  assert.equal(imageResize.getSrcPath("aave", null), null);

  let fetchedBlacklisted = false;
  fetchBufferMock = async () => {
    fetchedBlacklisted = true;
    return { ok: false, status: 404, contentType: null, responseUrl: "", buffer: Buffer.alloc(0) };
  };
  try {
    assert.equal(await imageResize.getRemoteImageBuffer("https://shibawallet.pro./logo.png"), null);
    assert.equal(await imageResize.getRemoteImageBuffer("https://sub.shibawallet.pro./logo.png"), null);
    assert.equal(fetchedBlacklisted, false);
  } finally {
    fetchBufferMock = null;
  }
});

test("token icon routes ignore Object.prototype keys, reject non-string geckoId, and reject corrupt Redis caches", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 7_200_000 });
  const origError = console.error;
  const origLog = console.log;
  const errorCalls = [];
  console.error = (...args) => errorCalls.push(args);
  console.log = () => {};
  try {
    redisStore.clear();
    s3Store.clear();
    tokenListMock = {
      tokens: { 1: {} },
      gecko: {},
      geckoPlatforms: {
        badplat: [{ chainId: -1, tokenAddress: "../bad" }],
      },
    };
    geckoLogoListMock = {};

    // Corrupt Redis caches ("{}" and malformed JSON) must not poison token resolution
    redisStore.set("token-list-v6", JSON.stringify({ Body: Buffer.from("{}").toString("base64"), ContentType: "application/json" }));
    redisStore.set("token-gecko-logos-v2", JSON.stringify({ Body: Buffer.from("{bad").toString("base64"), ContentType: "application/json" }));

    for (const geckoId of ["constructor", "__proto__", "toString", "valueOf", "hasOwnProperty", "badplat"]) {
      const res = mockRes();
      await tokensRoute.geckoTokensHandler(
        { params: { geckoId }, originalUrl: `/icons/tokens/gecko/${geckoId}` },
        res,
      );
      assert.equal(res.statusCode, 404, `expected 404 for gecko/${geckoId}`);
    }

    for (const [chainId, tokenAddress] of [["0", "constructor"], ["0", "__proto__"], ["1", "toString"], ["1", "constructor"]]) {
      const res = mockRes();
      await tokensRoute.default(
        { params: { chainId, tokenAddress }, originalUrl: `/icons/tokens/${chainId}/${tokenAddress}` },
        res,
      );
      assert.equal(res.statusCode, 404, `expected 404 for ${chainId}/${tokenAddress}`);
    }

    // Zero [getImage] errors should have been triggered by prototype lookups
    assert(!errorCalls.some(args => String(args[0]).includes("[getImage]")), "prototype keys must not call getRemoteImageBuffer");

    // Non-string, whitespace-padded, or unsafe geckoId returns 400 instead of 500 or flooding cache keys
    for (const badId of [undefined, null, 123, " bitcoin ", "\t\nbitcoin", "..", "bad id!"]) {
      const res = mockRes();
      await tokensRoute.geckoTokensHandler({ params: { geckoId: badId }, originalUrl: "/icons/tokens/gecko/bad" }, res);
      assert.equal(res.statusCode, 400, `expected 400 for geckoId=${String(badId)}`);
    }
  } finally {
    resetSharedMocks();
    t.mock.timers.reset();
    console.error = origError;
    console.log = origLog;
  }
});

test("fetch-and-store-tokens isolates single-item fetch errors and recovers from corrupt Redis cache", async () => {
  const origAdmin = process.env.ADMIN_AUTH;
  const origError = console.error;
  const origLog = console.log;
  console.error = () => {};
  console.log = () => {};
  process.env.ADMIN_AUTH = "batch-secret";
  try {
    redisStore.clear();
    s3Store.clear();
    const validPng = await sharp({
      create: { width: 4, height: 4, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } },
    }).png().toBuffer();

    // Corrupt Redis cache ("{}" without .tokens) falls back to compileTokenList
    redisStore.set("token-list-v6", JSON.stringify({ Body: Buffer.from("{}").toString("base64"), ContentType: "application/json" }));
    tokenListMock = {
      tokens: {
        1: {
          "0xfail": "https://assets.coingecko.com/coins/images/1/thumb/fail.png",
          "0xok": "https://assets.coingecko.com/coins/images/2/thumb/ok.png",
        },
      },
      gecko: {},
    };
    fetchBufferMock = async url => {
      if (url.includes("fail.png")) throw new Error("ECONNRESET");
      return { ok: true, status: 200, contentType: "image/png", responseUrl: url, buffer: validPng };
    };

    const res = mockRes();
    await fetchAndStoreRoute.default({ headers: { authorization: "Llama batch-secret" } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, "success");
    assert(s3Store.has("token/1/0xok"), "healthy item in batch must still succeed");
    assert(!s3Store.has("token/1/0xfail"));
  } finally {
    fetchBufferMock = null;
    console.error = origError;
    console.log = origLog;
    if (origAdmin === undefined) delete process.env.ADMIN_AUTH;
    else process.env.ADMIN_AUTH = origAdmin;
  }
});

test("getCache validates Redis JSON shape and setCache normalizes invalid TTL values", async () => {
  redisStore.clear();
  for (const raw of [
    '{"Body":"AQID"}',
    '{"Body":"AQID","ContentType":""}',
    '{"Body":"AQID","ContentType":"image/png\\r\\nX-Injected: 1"}',
    '{"Body":123,"ContentType":"image/png"}',
    "null",
  ]) {
    redisStore.set("bad-entry", raw);
    assert.equal(await cacheClient.getCache("bad-entry"), null, `expected null for ${raw}`);
  }

  redisSetCalls.length = 0;
  for (const badTtl of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, 1e21, 2_147_483_648, "", "   ", "abc", 0.5]) {
    await cacheClient.setCache({ Key: "ttl-test", Body: Buffer.from("a"), ContentType: "image/png" }, badTtl);
  }
  assert.deepEqual(
    redisSetCalls.map(c => c.ttl),
    Array(10).fill(cacheClient.DEFAULT_CACHE_TTL_SECONDS),
  );

  redisSetCalls.length = 0;
  await cacheClient.setCache({ Key: "ttl-str", Body: Buffer.from("a"), ContentType: "image/png" }, "120");
  await cacheClient.setCache({ Key: "ttl-flt", Body: Buffer.from("a"), ContentType: "image/png" }, 99.9);
  assert.deepEqual(redisSetCalls.map(c => c.ttl), [120, 99]);
});

test("app routes, static assets, error middleware (400/413/415/500), and entrypoint startup", async () => {
  const origLog = console.log;
  const origError = console.error;
  console.log = () => {};
  console.error = () => {};

  const server = await new Promise((resolve, reject) => {
    const srv = appModule.app.listen(0, "127.0.0.1", () => resolve(srv));
    srv.on("error", reject);
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // Static public/ file sets immutable cache headers
    const favRes = await fetch(`${baseUrl}/favicon.ico`);
    assert.equal(favRes.status, 200);
    assert.equal(favRes.headers.get("cache-control"), "public, max-age=31536000");

    // /icons/notfound lazily loads and caches buffer across repeated requests
    for (let i = 0; i < 2; i++) {
      const nfRes = await fetch(`${baseUrl}/icons/notfound`);
      assert.equal(nfRes.status, 200);
      assert.equal(nfRes.headers.get("content-type"), "image/png");
      assert((await nfRes.arrayBuffer()).byteLength > 0);
    }

    // Wildcard 404 route
    const missRes = await fetch(`${baseUrl}/no-such-route`);
    assert.equal(missRes.status, 404);
    assert.equal(await missRes.text(), "NOT FOUND");

    // 413 Payload Too Large (>100KB JSON body) & 415 Unsupported Media Type (invalid charset)
    const hugeRes = await fetch(`${baseUrl}/purge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: "x".repeat(200_000) }),
    });
    assert.equal(hugeRes.status, 413);
    assert.equal(await hugeRes.text(), "PAYLOAD TOO LARGE");

    const umtRes = await fetch(`${baseUrl}/purge`, {
      method: "POST",
      headers: { "content-type": "application/json; charset=bogus" },
      body: "{}",
    });
    assert.equal(umtRes.status, 415);
    assert.equal(await umtRes.text(), "UNSUPPORTED MEDIA TYPE");

    // Direct logger middleware invocation when req.socket is missing or lacks remoteAddress
    const loggerLayer = appModule.app._router.stack.find(layer => layer.name === "logger");
    assert(loggerLayer);
    let finishCb = null;
    let nextCalled = false;
    loggerLayer.handle(
      { socket: undefined, method: "GET", url: "/synthetic" },
      { statusCode: 200, on: (ev, cb) => { if (ev === "finish") finishCb = cb; } },
      () => { nextCalled = true; },
    );
    assert.equal(nextCalled, true);
    finishCb();

    // Direct error middleware invocation for headersSent, non-object/500 errors
    const errLayer = [...appModule.app._router.stack].reverse().find(layer => layer.handle.length === 4);
    assert(errLayer);
    let forwardedErr = null;
    const sentErr = new Error("already-sent");
    errLayer.handle(sentErr, {}, { headersSent: true }, err => { forwardedErr = err; });
    assert.equal(forwardedErr, sentErr);

    for (const errVal of [new Error("boom"), null, "str", { status: "400" }]) {
      const res = {
        statusCode: 0,
        body: null,
        headersSent: false,
        status(code) { this.statusCode = code; return this; },
        type() { return this; },
        send(b) { this.body = b; return this; },
      };
      errLayer.handle(errVal, {}, res, () => {});
      assert.equal(res.statusCode, 500);
      assert.equal(res.body, "ERROR");
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    await appModule.adminRateLimiter.resetKey("127.0.0.1");
    console.log = origLog;
    console.error = origError;
  }

  // Cover require.main === module and PORT env branch without binding a real socket
  const express = require("express");
  const origListen = express.application.listen;
  const origPort = process.env.PORT;
  const origCachedApp = require.cache[appPath];
  const origMain = require.main;
  const origLog2 = console.log;
  let listenedPort = null;
  console.log = () => {};
  try {
    process.env.PORT = "4321";
    express.application.listen = (p, cb) => {
      listenedPort = p;
      cb();
      return { close() {} };
    };
    delete require.cache[appPath];
    Module._load = function mainLoad(request, parent, isMain) {
      if (request === "dotenv") return { config: () => ({}) };
      if (request === "@sentry/node") {
        return {
          init: () => {},
          Handlers: {
            requestHandler: () => (_req, _res, next) => next(),
            errorHandler: () => (err, _req, _res, next) => next(err),
          },
        };
      }
      return originalLoad.apply(this, arguments);
    };
    Module._load(appPath, null, true);
    assert.equal(listenedPort, "4321");
  } finally {
    Module._load = originalLoad;
    express.application.listen = origListen;
    if (origPort === undefined) delete process.env.PORT;
    else process.env.PORT = origPort;
    if (origCachedApp) require.cache[appPath] = origCachedApp;
    else delete require.cache[appPath];
    if (origMain) process.mainModule = origMain;
    console.log = origLog2;
  }
});

test("cache-client covers retryStrategy, error events, S3/Redis failures, size caps, and Cloudflare purge", async (t) => {
  const origError = console.error;
  const origFetch = globalThis.fetch;
  const origZone = process.env.CF_ZONE;
  const origAuth = process.env.CF_PURGE_CACHE_AUTH;
  console.error = () => {};
  try {
    // Redis retryStrategy & error event listener
    assert.equal(redisOptions.retryStrategy(1), 200);
    assert.equal(redisOptions.retryStrategy(20), 2000);
    redisErrorListener(new Error("redis connection lost"));

    // setCache & getCache error catches
    redisSetError = new Error("set boom");
    assert.equal(await cacheClient.setCache({ Key: "k", Body: Buffer.from("a"), ContentType: "image/png" }), false);
    redisSetError = null;

    redisGetError = new Error("get boom");
    assert.equal(await cacheClient.getCache("k"), null);
    redisGetError = null;

    // deleteFileFromS3AndCache: success, redis del fail, s3 delete false, s3 delete throw
    redisStore.clear();
    s3Store.clear();
    redisStore.set("del-k", "v");
    redisStore.set("local:del-k", "v");
    redisStore.set("platform:del-k", "v");
    s3Store.set("del-k", { Body: Buffer.from("x"), ContentType: "image/png" });
    assert.equal(await cacheClient.deleteFileFromS3AndCache("del-k"), true);
    assert.equal(redisStore.size, 0);
    assert.equal(s3Store.size, 0);

    redisDelError = new Error("del boom");
    assert.equal(await cacheClient.deleteFileFromS3AndCache("del-k"), false);
    redisDelError = null;

    s3DeleteMock = async () => false;
    assert.equal(await cacheClient.deleteFileFromS3AndCache("del-k"), false);
    s3DeleteMock = async () => { throw new Error("s3 del throw"); };
    assert.equal(await cacheClient.deleteFileFromS3AndCache("del-k"), false);
    resetSharedMocks();

    // saveFileToS3AndCache: success, s3 false, redis fail, throw
    assert.equal(await cacheClient.saveFileToS3AndCache({ Key: "save-k", Body: Buffer.from("ok"), ContentType: "image/png" }), true);
    s3SaveMock = async () => false;
    assert.equal(await cacheClient.saveFileToS3AndCache({ Key: "save-k", Body: Buffer.from("ok"), ContentType: "image/png" }), false);
    s3SaveMock = async () => { throw new Error("s3 save throw"); };
    assert.equal(await cacheClient.saveFileToS3AndCache({ Key: "save-k", Body: Buffer.from("ok"), ContentType: "image/png" }), false);
    resetSharedMocks();

    // getFileFromS3OrCacheBuffer: redis hit, s3 hit <=2MB cached, s3 hit >2MB uncached, s3 miss, s3 throw
    redisStore.clear();
    s3Store.clear();
    await cacheClient.setCache({ Key: "cached-k", Body: Buffer.from("from-redis"), ContentType: "image/png" });
    assert.deepEqual(await cacheClient.getFileFromS3OrCacheBuffer("cached-k"), Buffer.from("from-redis"));

    s3Store.set("s3-small", { Body: Buffer.from("from-s3"), ContentType: "image/png" });
    assert.deepEqual(await cacheClient.getFileFromS3OrCacheBuffer("s3-small"), Buffer.from("from-s3"));
    assert(redisStore.has("s3-small"));

    const oversized = Buffer.alloc(cacheClient.MAX_CACHED_IMAGE_BYTES + 1, 1);
    s3Store.set("s3-huge", { Body: oversized, ContentType: "image/png" });
    assert.equal((await cacheClient.getFileFromS3OrCacheBuffer("s3-huge")).length, oversized.length);
    assert(!redisStore.has("s3-huge"), "oversized S3 object must not be written into Redis");

    assert.equal(await cacheClient.getFileFromS3OrCacheBuffer("s3-missing"), null);
    s3GetMock = async () => { throw new Error("s3 get throw"); };
    assert.equal(await cacheClient.getFileFromS3OrCacheBuffer("s3-err"), null);
    resetSharedMocks();

    // purgeCloudflareCache: missing creds (both, auth-only), success, failure/non-object/null json, fetch throw, timeout abort
    delete process.env.CF_ZONE;
    delete process.env.CF_PURGE_CACHE_AUTH;
    assert.equal(await cacheClient.purgeCloudflareCache(["https://icons.llamao.fi/a"]), false);
    process.env.CF_ZONE = "zone-1";
    assert.equal(await cacheClient.purgeCloudflareCache(["https://icons.llamao.fi/a"]), false);

    process.env.CF_PURGE_CACHE_AUTH = "cf-token";
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ success: true }) });
    assert.equal(await cacheClient.purgeCloudflareCache(["https://icons.llamao.fi/a"]), true);

    globalThis.fetch = async () => ({ ok: true, json: async () => ({ success: false }) });
    assert.equal(await cacheClient.purgeCloudflareCache(["https://icons.llamao.fi/a"]), false);

    globalThis.fetch = async () => ({ ok: true, json: async () => null });
    assert.equal(await cacheClient.purgeCloudflareCache(["https://icons.llamao.fi/a"]), false);

    globalThis.fetch = async () => ({ ok: true, json: async () => "not-an-object" });
    assert.equal(await cacheClient.purgeCloudflareCache(["https://icons.llamao.fi/a"]), false);

    globalThis.fetch = async () => ({ ok: false, json: async () => ({ success: true }) });
    assert.equal(await cacheClient.purgeCloudflareCache(["https://icons.llamao.fi/a"]), false);

    globalThis.fetch = async () => { throw new Error("network"); };
    assert.equal(await cacheClient.purgeCloudflareCache(["https://icons.llamao.fi/a"]), false);

    t.mock.timers.enable({ apis: ["setTimeout"] });
    let aborted = false;
    let onStart;
    const started = new Promise(resolve => { onStart = resolve; });
    globalThis.fetch = (_url, { signal }) => {
      onStart();
      return new Promise((_res, rej) => {
        signal.addEventListener("abort", () => { aborted = true; rej(new Error("aborted")); });
      });
    };
    const purgePromise = cacheClient.purgeCloudflareCache(["https://icons.llamao.fi/a"]);
    await started;
    t.mock.timers.tick(8_000);
    assert.equal(await purgePromise, false);
    assert.equal(aborted, true);
    t.mock.timers.reset();
  } finally {
    resetSharedMocks();
    globalThis.fetch = origFetch;
    console.error = origError;
    if (origZone === undefined) delete process.env.CF_ZONE;
    else process.env.CF_ZONE = origZone;
    if (origAuth === undefined) delete process.env.CF_PURGE_CACHE_AUTH;
    else process.env.CF_PURGE_CACHE_AUTH = origAuth;
  }
});

test("image-resize covers equity/flag/category handlers, Uint8Array, subdirectory exclusion, remote validation, and sharp errors", async () => {
  const origError = console.error;
  console.error = () => {};
  try {
    redisStore.clear();
    // Subdirectories inside assets/tokens must NOT be indexed as files, and dotfiles are rejected
    for (const subdir of ["gecko", "1"]) {
      assert.equal(imageResize.hasLocalAsset(subdir, "assets/tokens"), false);
      assert.equal(imageResize.getSrcPath(subdir, "assets/tokens"), null);
    }
    assert.equal(imageResize.isSafePathSegment(".hidden"), false);
    assert.equal(imageResize.hasLocalAsset("../bad", "assets/protocols"), false);
    assert.equal(imageResize.getSrcPath("aave.png", "assets/protocols"), path.resolve("assets/protocols/aave.png"));
    assert.equal(imageResize.getCacheKey({ originalUrl: "/" }), null);
    assert.equal(imageResize.getCacheKeyFromUrl("https://icons.llamao.fi/"), null);

    // fit parsing & non-GIF png/webp resizing
    assert.equal(imageResize.extractParams({ originalUrl: "/icons/protocols/aave?fit=cover" }).fit, "cover");
    assert.equal(imageResize.extractParams({ originalUrl: "/icons/protocols/aave?fit=invalid" }).fit, "contain");

    for (const fmt of ["png", "webp"]) {
      const res = mockRes();
      await imageResize.handleImageResize(
        { params: { category: "protocols", name: "aave" }, originalUrl: `/icons/protocols/aave?w=16&h=16&format=${fmt}`, url: `/icons/protocols/aave?w=16&h=16&format=${fmt}` },
        res,
      );
      assert.equal(res.statusCode, 200);
      assert.equal(res.headers["Content-Type"], `image/${fmt}`);
    }

    // resizeImageBuffer accepts Uint8Array and rejects non-Buffer inputs
    const tinyPng = await sharp({ create: { width: 4, height: 4, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
    const fromU8 = await imageResize.resizeImageBuffer({ width: 4, height: 4, fit: "contain", format: "webp" }, new Uint8Array(tinyPng));
    assert.equal(fromU8.contentType, "image/webp");
    await assert.rejects(
      imageResize.resizeImageBuffer({ width: 4, height: 4, fit: "contain", format: "webp" }, "not-a-buffer"),
      imageResize.InvalidResizeParamsError,
    );

    // handleEquityImageResize: alias US:CON -> CONCENTRA, unaliased US:AAPL + cache hit, missing 404, 500 + headersSent
    const conRes = mockRes();
    await imageResize.handleEquityImageResize(
      { params: { country: "US", ticker: "CON" }, originalUrl: "/icons/equities/US/CON?w=16&h=16", url: "/icons/equities/US/CON?w=16&h=16" },
      conRes,
    );
    assert.equal(conRes.statusCode, 200);

    for (let i = 0; i < 2; i++) {
      const aaplRes = mockRes();
      await imageResize.handleEquityImageResize(
        { params: { country: "US", ticker: "AAPL" }, originalUrl: "/icons/equities/US/AAPL?w=16&h=16", url: "/icons/equities/US/AAPL?w=16&h=16" },
        aaplRes,
      );
      assert.equal(aaplRes.statusCode, 200);
    }

    const eqMiss = mockRes();
    await imageResize.handleEquityImageResize(
      { params: { country: "US", ticker: "NO_SUCH_TICKER" }, originalUrl: "/icons/equities/US/NO_SUCH_TICKER", url: "/icons/equities/US/NO_SUCH_TICKER" },
      eqMiss,
    );
    assert.equal(eqMiss.statusCode, 404);

    const eqErr = mockRes();
    await imageResize.handleEquityImageResize({ params: null, url: "/eq-err" }, eqErr);
    assert.equal(eqErr.statusCode, 500);
    const eqSent = { ...mockRes(), headersSent: true };
    await imageResize.handleEquityImageResize({ params: null, url: "/eq-err" }, eqSent);
    assert.equal(eqSent.statusCode, 0);

    // handleEquityCountryFlagResize: bad 400, US 200, ZZ 404, 500 + headersSent
    const badFlag = mockRes();
    await imageResize.handleEquityCountryFlagResize(
      { params: { country: "../US" }, originalUrl: "/icons/equities/..%2FUS/flag", url: "/icons/equities/..%2FUS/flag" },
      badFlag,
    );
    assert.equal(badFlag.statusCode, 400);

    const usFlag = mockRes();
    await imageResize.handleEquityCountryFlagResize(
      { params: { country: "US" }, originalUrl: "/icons/equities/US/flag?w=16&h=16", url: "/icons/equities/US/flag?w=16&h=16" },
      usFlag,
    );
    assert.equal(usFlag.statusCode, 200);

    const zzFlag = mockRes();
    await imageResize.handleEquityCountryFlagResize(
      { params: { country: "ZZ" }, originalUrl: "/icons/equities/ZZ/flag", url: "/icons/equities/ZZ/flag" },
      zzFlag,
    );
    assert.equal(zzFlag.statusCode, 404);

    const flagErr = mockRes();
    await imageResize.handleEquityCountryFlagResize({ params: null, url: "/flag-err" }, flagErr);
    assert.equal(flagErr.statusCode, 500);
    const flagSent = { ...mockRes(), headersSent: true };
    await imageResize.handleEquityCountryFlagResize({ params: null, url: "/flag-err" }, flagSent);
    assert.equal(flagSent.statusCode, 0);

    // handleImageResize: invalid category 404, 500 + headersSent
    const badCat = mockRes();
    await imageResize.handleImageResize(
      { params: { category: "constructor", name: "aave" }, originalUrl: "/icons/constructor/aave", url: "/icons/constructor/aave" },
      badCat,
    );
    assert.equal(badCat.statusCode, 404);

    const imgErr = mockRes();
    await imageResize.handleImageResize({ params: null, url: "/img-err" }, imgErr);
    assert.equal(imgErr.statusCode, 500);
    const imgSent = { ...mockRes(), headersSent: true };
    await imageResize.handleImageResize({ params: null, url: "/img-err" }, imgSent);
    assert.equal(imgSent.statusCode, 0);

    // getImage missing asset & getRemoteImageBuffer invalid responses
    assert.equal(await imageResize.getImage("nonexistent-xyz", "assets/protocols"), null);

    const validSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>');
    for (const mockResp of [
      { ok: false, status: 404, contentType: "image/png", responseUrl: "https://example.com/a.png", buffer: Buffer.alloc(0) },
      { ok: true, status: 200, contentType: "text/html", responseUrl: "https://example.com/a.png", buffer: tinyPng },
      { ok: true, status: 200, contentType: null, responseUrl: "https://example.com/a.png", buffer: tinyPng },
      { ok: true, status: 200, contentType: "image/png", responseUrl: "https://example.com/a.png", buffer: Buffer.alloc(0) },
      { ok: true, status: 200, contentType: "image/svg+xml", responseUrl: "https://example.com/a.svg", buffer: validSvg },
      { ok: true, status: 200, contentType: "image/png", responseUrl: "https://example.com/bad.png", buffer: Buffer.from("not-an-image") },
    ]) {
      fetchBufferMock = async () => mockResp;
      assert.equal(await imageResize.getRemoteImageBuffer("https://example.com/a.png"), null);
    }
    fetchBufferMock = async () => { throw new Error("fetch boom"); };
    assert.equal(await imageResize.getRemoteImageBuffer("https://example.com/a.png"), null);
    fetchBufferMock = null;

    // Isolated mocked-sharp test covering getImage catch & getGifSharpOptions metadata fallbacks
    const origCachedIr = require.cache[imageResizePath];
    try {
      delete require.cache[imageResizePath];
      let sharpFailMetadata = true;
      const fakeSharp = () => ({
        async metadata() {
          if (sharpFailMetadata) throw new Error("corrupt file");
          return { format: "gif" };
        },
        resize() { return this; },
        gif() { return this; },
        async toBuffer() { return Buffer.from("GIF89a"); },
      });
      fakeSharp.fit = { contain: "contain" };
      Module._load = function sharpMockLoad(request, parent, isMain) {
        if (request === "dotenv") return { config: () => ({}) };
        if (request === "sharp") return fakeSharp;
        if (request === "./cache-client") return cacheClient;
        return originalLoad.apply(this, arguments);
      };
      const isolatedIr = require(imageResizePath);
      assert.equal(await isolatedIr.getImage("aave", "assets/protocols"), null);
      sharpFailMetadata = false;
      const fallbackGif = await isolatedIr.resizeImageBuffer(
        { width: 8, height: 8, fit: "contain", format: "webp" },
        Buffer.from("GIF89a"),
      );
      assert.equal(fallbackGif.contentType, "image/gif");
    } finally {
      Module._load = originalLoad;
      if (origCachedIr) require.cache[imageResizePath] = origCachedIr;
    }
  } finally {
    resetSharedMocks();
    console.error = origError;
  }
});

test("tokens route covers cache/in-flight, local, platform, S3, zero-address, gecko fallback, and error paths", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 14_400_000 });
  const expireCaches = () => t.mock.timers.tick(3_600_001);
  const origError = console.error;
  console.error = () => {};
  try {
    const samplePng = await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 0, g: 200, b: 100, alpha: 1 } } }).png().toBuffer();

    // 1. Concurrent in-flight coalescing for tokenList & geckoLogoList + malformed cached tokenList shapes
    expireCaches();
    redisStore.clear();
    s3Store.clear();
    let resolveList;
    let resolveGecko;
    let listCalls = 0;
    let geckoCalls = 0;
    compileTokenListOverride = () => {
      listCalls++;
      return new Promise(resolve => { resolveList = resolve; });
    };
    compileGeckoLogoListOverride = () => {
      geckoCalls++;
      return new Promise(resolve => { resolveGecko = resolve; });
    };
    const r1 = mockRes();
    const r2 = mockRes();
    const p1 = tokensRoute.geckoTokensHandler({ params: { geckoId: "coin-a" }, originalUrl: "/icons/tokens/gecko/coin-a" }, r1);
    const p2 = tokensRoute.geckoTokensHandler({ params: { geckoId: "coin-b" }, originalUrl: "/icons/tokens/gecko/coin-b" }, r2);
    await new Promise(resolve => setImmediate(resolve));
    resolveList({ tokens: {}, gecko: {}, geckoPlatforms: {} });
    await new Promise(resolve => setImmediate(resolve));
    resolveGecko({ "coin-a": "https://assets.coingecko.com/a.png" });
    fetchBufferMock = async () => ({ ok: true, status: 200, contentType: "image/png", responseUrl: "https://assets.coingecko.com/a.png", buffer: samplePng });
    await Promise.all([p1, p2]);
    assert.equal(listCalls, 1);
    assert.equal(geckoCalls, 1);
    assert.equal(r1.statusCode, 200);
    assert.equal(r2.statusCode, 404);
    compileTokenListOverride = null;
    compileGeckoLogoListOverride = null;

    // 2. Cached tokenList & geckoLogoList hits, plus invalid shapes (bad gecko, bad geckoPlatforms, non-object geckoLogos, malformed JSON)
    for (const [rawList, rawGecko] of [
      ['{"tokens":{},"gecko":"bad"}', "[]"],
      ['{"tokens":{},"geckoPlatforms":"bad"}', "{bad"],
      ["{bad-json", JSON.stringify({ cached: "https://assets.coingecko.com/cached.png" })],
      ['{"tokens":{}}', JSON.stringify({ cached: "https://assets.coingecko.com/cached.png" })],
    ]) {
      expireCaches();
      redisStore.clear();
      s3Store.clear();
      redisStore.set("token-list-v6", JSON.stringify({ Body: Buffer.from(rawList).toString("base64"), ContentType: "application/json" }));
      redisStore.set("token-gecko-logos-v2", JSON.stringify({ Body: Buffer.from(rawGecko).toString("base64"), ContentType: "application/json" }));
      const res = mockRes();
      await tokensRoute.geckoTokensHandler({ params: { geckoId: "cached" }, originalUrl: "/icons/tokens/gecko/cached" }, res);
      assert(res.statusCode === 200 || res.statusCode === 404);
    }

    // 3. Local gecko & chain token icons (miss + local: cache hit) via both handlers
    const localEthAsset = "0x5086bf358635b81d8c47c66d1c8b9e567db70c72";
    const blockedEthAddr = "0x2338a5d62E9A766289934e8d2e83a443e8065b83";
    expireCaches();
    redisStore.clear();
    s3Store.clear();
    for (let i = 0; i < 2; i++) {
      const gLocal = mockRes();
      await tokensRoute.geckoTokensHandler({ params: { geckoId: "1inch" }, originalUrl: "/icons/tokens/gecko/1inch?w=16&h=16" }, gLocal);
      assert.equal(gLocal.statusCode, 200);

      const c0Local = mockRes();
      await tokensRoute.default({ params: { chainId: "0", tokenAddress: "1inch" }, originalUrl: "/icons/tokens/0/1inch?w=16&h=16" }, c0Local);
      assert.equal(c0Local.statusCode, 200);

      const c1Local = mockRes();
      await tokensRoute.default(
        { params: { chainId: "1", tokenAddress: localEthAsset }, originalUrl: `/icons/tokens/1/${localEthAsset}?w=16&h=16` },
        c1Local,
      );
      assert.equal(c1Local.statusCode, 200);
    }

    // 4. Platform token resolution (local image, S3 buffer, remote fetch, blacklisted, invalid entries, unresolvable fallback, platform: cache hit)
    expireCaches();
    redisStore.clear();
    s3Store.clear();
    s3Store.set("token/1/0xs3plat", { Body: samplePng, ContentType: "image/png" });
    tokenListMock = {
      tokens: {
        1: {
          "0xRemoteExact": "https://assets.coingecko.com/exact.png",
          "0xremotelow": "https://assets.coingecko.com/low.png",
        },
      },
      gecko: {},
      geckoPlatforms: {
        "plat-local": [
          null,
          { chainId: -1, tokenAddress: "0x1" },
          { chainId: 1, tokenAddress: "../bad" },
          { chainId: 1, tokenAddress: blockedEthAddr.toLowerCase() },
          { chainId: 1, tokenAddress: localEthAsset },
        ],
        "plat-s3": [{ chainId: 1, tokenAddress: "0xs3plat" }],
        "plat-remote-exact": [{ chainId: 1, tokenAddress: "0xRemoteExact" }],
        "plat-remote-low": [{ chainId: 1, tokenAddress: "0xRemoteLow" }],
        "plat-miss": [{ chainId: 999999, tokenAddress: "0xnone" }],
      },
    };
    fetchBufferMock = async () => ({ ok: true, status: 200, contentType: "image/png", responseUrl: "https://assets.coingecko.com/ok.png", buffer: samplePng });

    for (const id of ["plat-local", "plat-local", "plat-s3", "plat-remote-exact", "plat-remote-low"]) {
      const rGecko = mockRes();
      await tokensRoute.geckoTokensHandler({ params: { geckoId: id }, originalUrl: `/icons/tokens/gecko/${id}?w=16&h=16` }, rGecko);
      assert.equal(rGecko.statusCode, 200, `gecko ${id}`);

      const rZero = mockRes();
      await tokensRoute.default({ params: { chainId: "0", tokenAddress: id }, originalUrl: `/icons/tokens/0/${id}?w=16&h=16` }, rZero);
      assert.equal(rZero.statusCode, 200, `chain 0 ${id}`);
    }
    const rPlatMiss = mockRes();
    await tokensRoute.default({ params: { chainId: "0", tokenAddress: "plat-miss" }, originalUrl: "/icons/tokens/0/plat-miss" }, rPlatMiss);
    assert.equal(rPlatMiss.statusCode, 404);

    // 5. Gecko rendered cache hit, S3 raw gecko hit, invalid query (!cacheKey)
    s3Store.set("token/gecko/s3-gecko", { Body: samplePng, ContentType: "image/png" });
    for (let i = 0; i < 2; i++) {
      const rS3G = mockRes();
      await tokensRoute.geckoTokensHandler({ params: { geckoId: "s3-gecko" }, originalUrl: "/icons/tokens/gecko/s3-gecko?w=16&h=16" }, rS3G);
      assert.equal(rS3G.statusCode, 200);
    }
    const badQueryGecko = mockRes();
    await tokensRoute.geckoTokensHandler({ params: { geckoId: "bitcoin" }, originalUrl: "/icons/tokens/gecko/bitcoin?w=abc" }, badQueryGecko);
    assert.equal(badQueryGecko.statusCode, 400);

    // 6. tokensHandler: blacklisted 404, unsafe chainId 400, whitespace-padded address 400, !cacheKey 400,
    //    rendered cache hit, 0x0 chain icon (hit + missing agg_icon + unknown chain), S3 HD hit,
    //    chainId="0" non-geckoId ("usd+"), chainId="0" gecko fallback (S3 raw hit, remote hit, remote miss)
    const blRes = mockRes();
    await tokensRoute.default({ params: { chainId: "1", tokenAddress: blockedEthAddr }, originalUrl: "/icons/tokens/1/0x2338" }, blRes);
    assert.equal(blRes.statusCode, 404);

    for (const [c, a] of [["9007199254740993", "0xabc"], ["1", " 0xabc "], ["0", " bitcoin "]]) {
      const rBad = mockRes();
      await tokensRoute.default({ params: { chainId: c, tokenAddress: a }, originalUrl: `/icons/tokens/${c}/bad` }, rBad);
      assert.equal(rBad.statusCode, 400);
    }

    const badQTok = mockRes();
    await tokensRoute.default({ params: { chainId: "1", tokenAddress: "0xabc" }, originalUrl: "/icons/tokens/1/0xabc?w=abc" }, badQTok);
    assert.equal(badQTok.statusCode, 400);

    // 0x0 chain icons: ethereum (200 + rendered cache hit), scroll (missing agg_icon -> 404), unknown chain 999999 (-> 404)
    for (let i = 0; i < 2; i++) {
      const ethZero = mockRes();
      await tokensRoute.default(
        { params: { chainId: "1", tokenAddress: "0x0000000000000000000000000000000000000000" }, originalUrl: "/icons/tokens/1/0x0000000000000000000000000000000000000000?w=16&h=16" },
        ethZero,
      );
      assert.equal(ethZero.statusCode, 200);
    }
    const scrollZero = mockRes();
    await tokensRoute.default(
      { params: { chainId: "534352", tokenAddress: "0x0000000000000000000000000000000000000000" }, originalUrl: "/icons/tokens/534352/0x0" },
      scrollZero,
    );
    assert.equal(scrollZero.statusCode, 404);

    const unknownZero = mockRes();
    await tokensRoute.default(
      { params: { chainId: "999999", tokenAddress: "0x0000000000000000000000000000000000000000" }, originalUrl: "/icons/tokens/999999/0x0" },
      unknownZero,
    );
    assert.equal(unknownZero.statusCode, 404);

    // S3 HD buffer hit
    s3Store.set("token/1/0xs3hd", { Body: samplePng, ContentType: "image/png" });
    const s3Hd = mockRes();
    await tokensRoute.default({ params: { chainId: "1", tokenAddress: "0xs3hd" }, originalUrl: "/icons/tokens/1/0xs3hd?w=16&h=16" }, s3Hd);
    assert.equal(s3Hd.statusCode, 200);

    // chainId="0" non-geckoId & gecko fallback (raw S3 hit, remote hit, remote miss)
    expireCaches();
    redisStore.clear();
    s3Store.set("token/gecko/g-raw-s3", { Body: samplePng, ContentType: "image/png" });
    geckoLogoListMock = {
      "g-raw-s3": "https://assets.coingecko.com/raw.png",
      "g-remote-ok": "https://assets.coingecko.com/ok.png",
      "g-remote-miss": "https://assets.coingecko.com/miss.png",
    };
    const usdPlus = mockRes();
    await tokensRoute.default({ params: { chainId: "0", tokenAddress: "usd+" }, originalUrl: "/icons/tokens/0/usd+" }, usdPlus);
    assert.equal(usdPlus.statusCode, 404);

    const gRaw = mockRes();
    await tokensRoute.default({ params: { chainId: "0", tokenAddress: "g-raw-s3" }, originalUrl: "/icons/tokens/0/g-raw-s3" }, gRaw);
    assert.equal(gRaw.statusCode, 200);

    const gOk = mockRes();
    await tokensRoute.default({ params: { chainId: "0", tokenAddress: "g-remote-ok" }, originalUrl: "/icons/tokens/0/g-remote-ok" }, gOk);
    assert.equal(gOk.statusCode, 200);

    fetchBufferMock = async () => ({ ok: false, status: 404, contentType: null, responseUrl: "", buffer: Buffer.alloc(0) });
    const gMiss = mockRes();
    await tokensRoute.default({ params: { chainId: "0", tokenAddress: "g-remote-miss" }, originalUrl: "/icons/tokens/0/g-remote-miss" }, gMiss);
    assert.equal(gMiss.statusCode, 404);

    // 7. Catch blocks & headersSent guards on both geckoTokensHandler and tokensHandler
    const gErr = mockRes();
    await tokensRoute.geckoTokensHandler({ params: null, originalUrl: "/g-boom" }, gErr);
    assert.equal(gErr.statusCode, 500);
    const gSent = { ...mockRes(), headersSent: true };
    await tokensRoute.geckoTokensHandler({ params: null, originalUrl: "/g-boom" }, gSent);
    assert.equal(gSent.statusCode, 0);

    const tErr = mockRes();
    await tokensRoute.default({ params: null, originalUrl: "/t-boom" }, tErr);
    assert.equal(tErr.statusCode, 500);
    const tSent = { ...mockRes(), headersSent: true };
    await tokensRoute.default({ params: null, originalUrl: "/t-boom" }, tSent);
    assert.equal(tSent.statusCode, 0);
  } finally {
    resetSharedMocks();
    t.mock.timers.reset();
    console.error = origError;
  }
});

test("fetch-and-store-tokens covers cached lists, single-flight coalescing, progress logging, key validation, and 500s", async () => {
  const origAdmin = process.env.ADMIN_AUTH;
  const origError = console.error;
  const origLog = console.log;
  console.error = () => {};
  console.log = () => {};
  process.env.ADMIN_AUTH = "sync-secret";
  const authReq = { headers: { authorization: "Llama sync-secret" } };
  try {
    const validPng = await sharp({ create: { width: 4, height: 4, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } } }).png().toBuffer();

    // 1. Valid cached token list with gecko tokens, mixed-case addresses, invalid entries skipped, 25+ items hitting exists & progress log
    redisStore.clear();
    s3Store.clear();
    const chain1 = {
      "../evil": "https://assets.coingecko.com/evil.png",
      "0xNonStr": 123,
      "0xMixedCase": "https://assets.coingecko.com/coins/images/1/thumb/mixed.png",
    };
    for (let i = 0; i < 25; i++) {
      chain1[`0xexisting${i}`] = `https://assets.coingecko.com/coins/images/${i}/thumb/a.png`;
      s3Store.set(`token/1/0xexisting${i}`, { Body: validPng, ContentType: "image/png" });
    }
    const cachedList = {
      tokens: {
        badChain: { "0x1": "https://assets.coingecko.com/x.png" },
        1: chain1,
        2: "not-an-object",
      },
      gecko: {
        "../bad": "https://assets.coingecko.com/bad.png",
        "bad!": "https://assets.coingecko.com/bad.png",
        "BTC": "https://assets.coingecko.com/coins/images/1/thumb/btc.png",
        "non-cg": "https://evil.example/x.png",
      },
    };
    redisStore.set("token-list-v6", JSON.stringify({ Body: Buffer.from(JSON.stringify(cachedList)).toString("base64"), ContentType: "application/json" }));
    fetchBufferMock = async url => ({ ok: true, status: 200, contentType: "image/png", responseUrl: url, buffer: validPng });

    const okRes = mockRes();
    await fetchAndStoreRoute.default(authReq, okRes);
    assert.equal(okRes.statusCode, 200);
    assert(s3Store.has("token/1/0xmixedcase"));
    assert(s3Store.has("token/gecko/btc"));
    assert(!s3Store.has("token/1/../evil"));
    assert(!s3Store.has("token/gecko/../bad"));

    // 2. Cached list with invalid gecko shape, malformed JSON, and missing gecko field
    for (const raw of ['{"tokens":{},"gecko":"bad"}', "{bad-json", '{"tokens":{}}']) {
      redisStore.clear();
      tokenListMock = { tokens: {} };
      redisStore.set("token-list-v6", JSON.stringify({ Body: Buffer.from(raw).toString("base64"), ContentType: "application/json" }));
      const r = mockRes();
      await fetchAndStoreRoute.default(authReq, r);
      assert.equal(r.statusCode, 200);
    }

    // 3. Invalid upstream responses (not ok, non-image contentType, null contentType, empty buffer)
    redisStore.clear();
    s3Store.clear();
    tokenListMock = {
      tokens: {
        1: {
          "0xnotok": "https://assets.coingecko.com/notok.png",
          "0xbadct": "https://assets.coingecko.com/badct.png",
          "0xnullct": "https://assets.coingecko.com/nullct.png",
          "0xempty": "https://assets.coingecko.com/empty.png",
        },
      },
    };
    fetchBufferMock = async url => {
      if (url.includes("notok")) return { ok: false, status: 404, contentType: "image/png", responseUrl: url, buffer: validPng };
      if (url.includes("badct")) return { ok: true, status: 200, contentType: "text/plain", responseUrl: url, buffer: validPng };
      if (url.includes("nullct")) return { ok: true, status: 200, contentType: null, responseUrl: url, buffer: validPng };
      return { ok: true, status: 200, contentType: "image/png", responseUrl: url, buffer: Buffer.alloc(0) };
    };
    const skipRes = mockRes();
    await fetchAndStoreRoute.default(authReq, skipRes);
    assert.equal(skipRes.statusCode, 200);
    assert.equal(s3Store.size, 0);

    // 4. Single-flight coalescing on concurrent requests
    redisStore.clear();
    let compileCalls = 0;
    let releaseCompile;
    compileTokenListOverride = () => {
      compileCalls++;
      return new Promise(resolve => { releaseCompile = resolve; });
    };
    const c1 = mockRes();
    const c2 = mockRes();
    const cp1 = fetchAndStoreRoute.default(authReq, c1);
    const cp2 = fetchAndStoreRoute.default(authReq, c2);
    await new Promise(resolve => setImmediate(resolve));
    releaseCompile({ tokens: {} });
    await Promise.all([cp1, cp2]);
    assert.equal(compileCalls, 1);
    assert.equal(c1.statusCode, 200);
    assert.equal(c2.statusCode, 200);

    // 5. Outer 500 error catch when compileTokenList rejects
    compileTokenListOverride = async () => { throw new Error("catalog down"); };
    const errRes = mockRes();
    await fetchAndStoreRoute.default(authReq, errRes);
    assert.equal(errRes.statusCode, 500);
    assert.deepEqual(errRes.body, { error: "INTERNAL_ERROR" });
  } finally {
    resetSharedMocks();
    console.error = origError;
    console.log = origLog;
    if (origAdmin === undefined) delete process.env.ADMIN_AUTH;
    else process.env.ADMIN_AUTH = origAdmin;
  }
});
