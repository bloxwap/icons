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
let fetchBufferMock = null;
let s3ExistsMock = async key => s3Store.has(key);
let tokenListMock = { tokens: {}, gecko: {}, geckoPlatforms: {} };
let geckoLogoListMock = {};

class MockRedis {
  on() {}
  async set(key, value, exFlag, ttl) {
    redisSetCalls.push({ key, exFlag, ttl });
    redisStore.set(key, value);
    return "OK";
  }
  async get(key) {
    return redisStore.get(key) ?? null;
  }
  async del(...keys) {
    for (const k of keys) redisStore.delete(k);
    return keys.length;
  }
}

const originalLoad = Module._load;
Module._load = function mockedLoad(request, parent, isMain) {
  if (request === "dotenv") return { config: () => ({}) };
  if (request === "ioredis") return MockRedis;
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
      saveFileToS3: async ({ Key, Body, ContentType }) => {
        s3Store.set(Key, { Body, ContentType });
        return true;
      },
      getFileFromS3: async key => s3Store.get(key) ?? null,
      deleteFileFromS3: async key => {
        s3Store.delete(key);
        return true;
      },
    };
  }
  if (parent && parent.filename === fetchAndStorePath && request === "../token-list") {
    return {
      TOKEN_LIST_CACHE_KEY: "token-list-v6",
      compileTokenList: async () => tokenListMock,
    };
  }
  if (parent && parent.filename === tokensPath && request === "../token-list") {
    return {
      TOKEN_LIST_CACHE_KEY: "token-list-v6",
      GECKO_LOGO_LIST_CACHE_KEY: "token-gecko-logos-v2",
      compileTokenList: async () => tokenListMock,
      compileGeckoLogoList: async () => geckoLogoListMock,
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

test("token icon routes ignore Object.prototype keys, reject non-string geckoId, and reject corrupt Redis caches", async () => {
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

    // Non-string geckoId returns 400 instead of 500
    for (const badId of [undefined, null, 123]) {
      const res = mockRes();
      await tokensRoute.geckoTokensHandler({ params: { geckoId: badId }, originalUrl: "/icons/tokens/gecko/" }, res);
      assert.equal(res.statusCode, 400);
    }
  } finally {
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
  for (const raw of ['{"Body":"AQID"}', '{"Body":"AQID","ContentType":""}', '{"Body":123,"ContentType":"image/png"}', "null"]) {
    redisStore.set("bad-entry", raw);
    assert.equal(await cacheClient.getCache("bad-entry"), null, `expected null for ${raw}`);
  }

  redisSetCalls.length = 0;
  for (const badTtl of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, "", "   ", "abc", 0.5]) {
    await cacheClient.setCache({ Key: "ttl-test", Body: Buffer.from("a"), ContentType: "image/png" }, badTtl);
  }
  assert.deepEqual(
    redisSetCalls.map(c => c.ttl),
    Array(8).fill(cacheClient.DEFAULT_CACHE_TTL_SECONDS),
  );

  redisSetCalls.length = 0;
  await cacheClient.setCache({ Key: "ttl-str", Body: Buffer.from("a"), ContentType: "image/png" }, "120");
  await cacheClient.setCache({ Key: "ttl-flt", Body: Buffer.from("a"), ContentType: "image/png" }, 99.9);
  assert.deepEqual(redisSetCalls.map(c => c.ttl), [120, 99]);
});
