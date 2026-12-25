const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

const distRoot = path.join(__dirname, "..", "dist");
const asyncTimeoutPath = path.join(distRoot, "utils", "async-timeout.js");
const s3ClientPath = path.join(distRoot, "utils", "s3-client.js");
const rootRoutePath = path.join(distRoot, "routes", "index.js");
const purgeRoutePath = path.join(distRoot, "routes", "purge.js");

let s3SendMock = async () => ({});
let deleteFileFromS3AndCacheMock = async () => true;
let purgeCloudflareCacheMock = async () => true;
let getCacheKeyFromUrlMock = url => (url.startsWith("https://") ? `key:${url}` : null);

class MockCommand {
  constructor(input) {
    this.input = input;
  }
}

const originalLoad = Module._load;
Module._load = function mockedLoad(request, parent, isMain) {
  if (request === "dotenv") return { config: () => ({}) };
  if (request === "@aws-sdk/client-s3") {
    return {
      S3Client: class {
        send(...args) {
          return s3SendMock(...args);
        }
      },
      HeadObjectCommand: class extends MockCommand {},
      PutObjectCommand: class extends MockCommand {},
      GetObjectCommand: class extends MockCommand {},
      DeleteObjectCommand: class extends MockCommand {},
    };
  }
  if (parent && parent.filename === purgeRoutePath) {
    if (request === "../utils/cache-client") {
      return {
        deleteFileFromS3AndCache: (...args) => deleteFileFromS3AndCacheMock(...args),
        purgeCloudflareCache: (...args) => purgeCloudflareCacheMock(...args),
      };
    }
    if (request === "../utils/image-resize") {
      return {
        getCacheKeyFromUrl: (...args) => getCacheKeyFromUrlMock(...args),
      };
    }
  }
  return originalLoad.apply(this, arguments);
};

const asyncTimeout = require(asyncTimeoutPath);
const s3Client = require(s3ClientPath);
const rootRoute = require(rootRoutePath).default;
const purgeRoute = require(purgeRoutePath).default;

Module._load = originalLoad;

function mockRes() {
  return {
    statusCode: 0,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    send(body) {
      this.body = body;
      return this;
    },
  };
}

test("async-timeout handles success, timeout, JSON fetches, buffer fetches, and SSRF/size protections", async (t) => {
  const TEST_TIMEOUT_MS = 5_000;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const origFetch = globalThis.fetch;
  try {
    assert.equal(await asyncTimeout.withTimeout(Promise.resolve("ok"), TEST_TIMEOUT_MS, "fast"), "ok");
    const slowPromise = asyncTimeout.withTimeout(new Promise(() => {}), 5, "slow");
    slowPromise.catch(() => {});
    t.mock.timers.tick(5);
    await assert.rejects(
      slowPromise,
      err => err instanceof asyncTimeout.TimeoutError && err.name === "TimeoutError" && /slow timed out after 5ms/.test(err.message),
    );

  // IPv4 and IPv6 private/reserved SSRF range checks (including uncompressed IPv6 and IPv4 zone IDs)
  for (const blockedIp of [
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "127.0.0.1",
    "8.8.8.8%eth0",
    "169.254.169.254",
    "172.16.0.1",
    "192.0.0.1",
    "192.0.2.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "240.0.0.1",
    "::",
    "::1",
    "[::1]",
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "::ffff:127.0.0.1",
    "64:ff9b::1",
    "100::1",
    "2001:db8::1",
    "2001:0db8:0000:0000:0000:0000:0000:0001",
    "2001::1",
    "2002:c0a8:101::1",
    "fc00::1",
    "fd12::1",
    "fe80::1%en0",
    "fec0::1",
    "ff02::1",
    "::ffff:0:127.0.0.1",
    "::ffff:0:169.254.169.254",
    "64:ff9b:1::127.0.0.1",
    "2001:2::1",
    "2001:10::1",
    "2001:20::1",
    "3fff::1",
    "not-an-ip",
    null,
    undefined,
    123,
  ]) {
    assert.equal(asyncTimeout.isPrivateOrReservedIp(blockedIp), true, `expected blocked: ${blockedIp}`);
  }
  for (const publicIp of [
    "1.1.1.1",
    "93.184.215.14",
    "2606:4700:4700::1111",
    "2606:4700:4700:0000:0000:0000:0000:1111",
    "::ffff:1.1.1.1",
  ]) {
    assert.equal(asyncTimeout.isPrivateOrReservedIp(publicIp), false, `expected public: ${publicIp}`);
  }

  // Trailing-dot hostnames and reserved IPv6 URLs are blocked by parseSafeRemoteUrl
  for (const blockedUrl of [
    "https://localhost./secret",
    "https://foo.localhost./secret",
    "https://foo.local./secret",
    "https://metadata.google.internal./computeMetadata/v1/",
    "https://.../",
    "https://[::ffff:0:127.0.0.1]/",
    "https://[64:ff9b:1::127.0.0.1]/",
    "https://[2001:2::1]/",
    "https://[2001:10::1]/",
    "https://[2001:20::1]/",
    "https://[3fff::1]/",
  ]) {
    assert.throws(() => asyncTimeout.parseSafeRemoteUrl(blockedUrl), /Blocked/, `expected blocked URL: ${blockedUrl}`);
  }

  // CoinGecko URL strict parsing (blocks substring/userinfo/port/protocol/trailing-dot bypasses)
  assert.equal(asyncTimeout.isAllowedCoinGeckoUrl("https://assets.coingecko.com/coins/images/1/large/btc.png"), true);
  for (const badUrl of [
    "http://assets.coingecko.com/x.png",
    "https://assets.coingecko.com./x.png",
    "https://assets.coingecko.com.attacker.com/x.png",
    "https://assets.coingecko.com@169.254.169.254/latest/meta-data/",
    "https://assets.coingecko.com:8443/x.png",
    "https://localhost/x.png",
    "https://foo.localhost/x.png",
    "https://foo.local/x.png",
    "https://metadata.google.internal/x.png",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::1]/x.png",
    "not a url",
  ]) {
    assert.equal(asyncTimeout.isAllowedCoinGeckoUrl(badUrl), false, `expected rejected: ${badUrl}`);
  }

  const publicLookup = async () => [{ address: "93.184.215.14" }];
  const privateLookup = async () => [{ address: "169.254.169.254" }];
  const emptyLookup = async () => [];

  // Branch where timer callback never had a timeout handle cleared (covered naturally via sync throw/resolve)
    globalThis.fetch = async (_url, { signal, redirect }) => {
      assert(signal instanceof AbortSignal);
      assert.equal(redirect, "error");
      return {
        ok: true,
        status: 200,
        url: "https://example.com/data.json",
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => ({ hello: "world" }),
      };
    };
    assert.deepEqual(
      await asyncTimeout.fetchJsonWithTimeout("https://example.com/data.json", TEST_TIMEOUT_MS, { lookup: publicLookup }),
      { hello: "world" },
    );

    // Default DNS lookup path (no custom lookup option)
    const dnsPromises = require("node:dns").promises;
    const origLookup = dnsPromises.lookup;
    dnsPromises.lookup = async () => [{ address: "93.184.215.14" }];
    try {
      assert.deepEqual(
        await asyncTimeout.fetchJsonWithTimeout("https://example.com/default-dns.json", TEST_TIMEOUT_MS),
        { hello: "world" },
      );
    } finally {
      dnsPromises.lookup = origLookup;
    }

    // Invalid timeoutMs values are rejected with RangeError
    for (const badTimeout of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY, 2_147_483_648, "100"]) {
      await assert.rejects(asyncTimeout.withTimeout(Promise.resolve("ok"), badTimeout, "bad"), RangeError);
      await assert.rejects(
        asyncTimeout.fetchJsonWithTimeout("https://example.com/data.json", badTimeout, { lookup: publicLookup }),
        RangeError,
      );
      await assert.rejects(
        asyncTimeout.fetchBufferWithTimeout("https://example.com/img.png", badTimeout, { lookup: publicLookup }),
        RangeError,
      );
    }

    // Streamed JSON response
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      url: "https://example.com/stream.json",
      headers: new Headers({ "content-type": "application/json" }),
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"streamed":true}'));
          controller.close();
        },
      }),
    });
    assert.deepEqual(
      await asyncTimeout.fetchJsonWithTimeout("https://example.com/stream.json", TEST_TIMEOUT_MS, { lookup: publicLookup }),
      { streamed: true },
    );

    // Non-ok JSON response (with and without rejecting body.cancel)
    globalThis.fetch = async () => ({ ok: false, status: 503 });
    await assert.rejects(
      asyncTimeout.fetchJsonWithTimeout("https://example.com/fail", TEST_TIMEOUT_MS, { lookup: publicLookup }),
      /Request failed with 503/,
    );
    globalThis.fetch = async () => ({
      ok: false,
      status: 502,
      body: { cancel: () => Promise.reject(new Error("cancel fail")) },
    });
    await assert.rejects(
      asyncTimeout.fetchJsonWithTimeout("https://example.com/fail2", TEST_TIMEOUT_MS, { lookup: publicLookup }),
      /Request failed with 502/,
    );

    // JSON response enforces maxBytes across json-only, text-only, and arrayBuffer mocks
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      url: "https://example.com/huge.json",
      headers: new Headers({ "content-length": "999999" }),
      json: async () => ({ big: "x".repeat(500) }),
    });
    await assert.rejects(
      asyncTimeout.fetchJsonWithTimeout("https://example.com/huge.json", TEST_TIMEOUT_MS, { lookup: publicLookup, maxBytes: 10 }),
      /maximum allowed size/,
    );

    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      url: "https://example.com/huge-no-cl.json",
      headers: new Headers(),
      json: async () => ({ big: "x".repeat(500) }),
    });
    await assert.rejects(
      asyncTimeout.fetchJsonWithTimeout("https://example.com/huge-no-cl.json", TEST_TIMEOUT_MS, { lookup: publicLookup, maxBytes: 10 }),
      /maximum allowed size/,
    );

    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      url: "https://example.com/text.json",
      headers: new Headers(),
      text: async () => '{"ok":true}',
    });
    assert.deepEqual(
      await asyncTimeout.fetchJsonWithTimeout("https://example.com/text.json", TEST_TIMEOUT_MS, { lookup: publicLookup, maxBytes: 64 }),
      { ok: true },
    );
    await assert.rejects(
      asyncTimeout.fetchJsonWithTimeout("https://example.com/text.json", TEST_TIMEOUT_MS, { lookup: publicLookup, maxBytes: 5 }),
      /maximum allowed size/,
    );

    // Invalid maxBytes values are rejected with RangeError
    for (const badMax of [Number.NaN, 0, -5, Number.POSITIVE_INFINITY]) {
      await assert.rejects(
        asyncTimeout.fetchJsonWithTimeout("https://example.com/data.json", TEST_TIMEOUT_MS, { lookup: publicLookup, maxBytes: badMax }),
        RangeError,
      );
      await assert.rejects(
        asyncTimeout.fetchBufferWithTimeout("https://example.com/img.png", TEST_TIMEOUT_MS, { lookup: publicLookup, maxBytes: badMax }),
        RangeError,
      );
    }

    // Abort timeout triggers AbortController.abort() in fetchJsonWithTimeout
    let jsonAborted = false;
    let onJsonFetchStarted;
    const jsonFetchStarted = new Promise(resolve => { onJsonFetchStarted = resolve; });
    globalThis.fetch = (_url, { signal }) => {
      onJsonFetchStarted();
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          jsonAborted = true;
          reject(new Error("aborted"));
        });
      });
    };
    const hangJsonPromise = asyncTimeout.fetchJsonWithTimeout("https://example.com/hang", TEST_TIMEOUT_MS, { lookup: publicLookup });
    hangJsonPromise.catch(() => {});
    await jsonFetchStarted;
    t.mock.timers.tick(TEST_TIMEOUT_MS);
    await assert.rejects(hangJsonPromise, /aborted/);
    assert.equal(jsonAborted, true);

    // OK buffer response (arrayBuffer fallback)
    globalThis.fetch = async (_url, { redirect }) => {
      assert.equal(redirect, "error");
      return {
        ok: true,
        status: 200,
        url: "https://example.com/img.png",
        headers: new Headers({ "content-type": "image/png" }),
        arrayBuffer: async () => Uint8Array.from([1, 2, 3]).buffer,
      };
    };
    const bufOk = await asyncTimeout.fetchBufferWithTimeout("https://example.com/img.png", TEST_TIMEOUT_MS, { lookup: publicLookup });
    assert.equal(bufOk.ok, true);
    assert.equal(bufOk.status, 200);
    assert.equal(bufOk.contentType, "image/png");
    assert.equal(bufOk.responseUrl, "https://example.com/img.png");
    assert.deepEqual(bufOk.buffer, Buffer.from([1, 2, 3]));

    // Public IPv4 and bracketed IPv6 literals skip DNS lookup and succeed
    const ipBufOk = await asyncTimeout.fetchBufferWithTimeout("https://1.1.1.1/img.png", TEST_TIMEOUT_MS);
    assert.equal(ipBufOk.ok, true);
    const ipv6BufOk = await asyncTimeout.fetchBufferWithTimeout("https://[2606:4700:4700::1111]/img.png", TEST_TIMEOUT_MS);
    assert.equal(ipv6BufOk.ok, true);

    // SSRF DNS rejection (private IP and empty DNS)
    await assert.rejects(
      asyncTimeout.fetchBufferWithTimeout("https://evil.example/img.png", TEST_TIMEOUT_MS, { lookup: privateLookup }),
      /Blocked private or reserved IP/,
    );
    await assert.rejects(
      asyncTimeout.fetchBufferWithTimeout("https://empty.example/img.png", TEST_TIMEOUT_MS, { lookup: emptyLookup }),
      /no addresses/,
    );

    // Content-Length cap enforcement (including rejecting body.cancel)
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      url: "https://example.com/big.png",
      headers: new Headers({ "content-type": "image/png", "content-length": "99999999" }),
      body: { cancel: () => Promise.reject(new Error("cancel fail")) },
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    await assert.rejects(
      asyncTimeout.fetchBufferWithTimeout("https://example.com/big.png", TEST_TIMEOUT_MS, { lookup: publicLookup, maxBytes: 16 }),
      /maximum allowed size/,
    );

    // Streamed body byte cap enforcement (including empty chunk skip & rejecting reader.cancel)
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      url: "https://example.com/stream-big.png",
      headers: new Headers({ "content-type": "image/png" }),
      body: {
        getReader() {
          let step = 0;
          return {
            async read() {
              step++;
              if (step === 1) return { done: false, value: undefined };
              if (step === 2) return { done: false, value: new Uint8Array(10) };
              return { done: false, value: new Uint8Array(10) };
            },
            cancel: () => Promise.reject(new Error("reader cancel fail")),
            releaseLock() {},
          };
        },
      },
    });
    await assert.rejects(
      asyncTimeout.fetchBufferWithTimeout("https://example.com/stream-big.png", TEST_TIMEOUT_MS, { lookup: publicLookup, maxBytes: 15 }),
      /maximum allowed size/,
    );

    // ArrayBuffer fallback byte cap enforcement
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      url: "https://example.com/ab-big.png",
      headers: new Headers({ "content-type": "image/png" }),
      arrayBuffer: async () => new Uint8Array(20).buffer,
    });
    await assert.rejects(
      asyncTimeout.fetchBufferWithTimeout("https://example.com/ab-big.png", TEST_TIMEOUT_MS, { lookup: publicLookup, maxBytes: 15 }),
      /maximum allowed size/,
    );

    // Non-ok buffer response (with and without rejecting body.cancel)
    globalThis.fetch = async () => ({
      ok: false,
      status: 404,
      url: "https://example.com/missing.png",
      headers: new Headers(),
      body: { cancel: () => Promise.reject(new Error("buf cancel fail")) },
    });
    const bufMiss = await asyncTimeout.fetchBufferWithTimeout("https://example.com/missing.png", TEST_TIMEOUT_MS, { lookup: publicLookup });
    assert.equal(bufMiss.ok, false);
    assert.equal(bufMiss.status, 404);
    assert.equal(bufMiss.buffer.length, 0);

    // Abort timeout in fetchBufferWithTimeout
    let bufAborted = false;
    let onBufFetchStarted;
    const bufFetchStarted = new Promise(resolve => { onBufFetchStarted = resolve; });
    globalThis.fetch = (_url, { signal }) => {
      onBufFetchStarted();
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          bufAborted = true;
          reject(new Error("aborted"));
        });
      });
    };
    const hangBufPromise = asyncTimeout.fetchBufferWithTimeout("https://example.com/hang.png", TEST_TIMEOUT_MS, { lookup: publicLookup });
    hangBufPromise.catch(() => {});
    await bufFetchStarted;
    t.mock.timers.tick(TEST_TIMEOUT_MS);
    await assert.rejects(hangBufPromise, /aborted/);
    assert.equal(bufAborted, true);
  } finally {
    globalThis.fetch = origFetch;
    t.mock.timers.reset();
  }
});

test("s3-client handles head, put, get, delete, 404 variants, empty bodies, and errors", async (t) => {
  const origError = console.error;
  console.error = () => {};
  try {
    // doesFileExistInS3: hit, 404 variants (Code, name NotFound, name NoSuchKey, $metadata 404), unexpected error
    s3SendMock = async () => ({});
    assert.equal(await s3Client.doesFileExistInS3("k"), true);
    for (const err of [
      { Code: "NoSuchKey" },
      { name: "NotFound" },
      { name: "NoSuchKey" },
      { $metadata: { httpStatusCode: 404 } },
      null,
      new Error("boom"),
    ]) {
      s3SendMock = async () => { throw err; };
      assert.equal(await s3Client.doesFileExistInS3("k"), false);
    }

    // saveFileToS3: success & error
    s3SendMock = async () => ({});
    assert.equal(await s3Client.saveFileToS3({ Key: "k", Body: Buffer.from("a"), ContentType: "image/png" }), true);
    s3SendMock = async () => { throw new Error("write fail"); };
    assert.equal(await s3Client.saveFileToS3({ Key: "k", Body: Buffer.from("a"), ContentType: "image/png" }), false);

    // getFileFromS3: success, missing Body, empty Body, missing ContentType, NotFound, generic error
    s3SendMock = async () => ({
      ContentType: "image/webp",
      Body: { transformToByteArray: async () => Uint8Array.from([9, 8]) },
    });
    const got = await s3Client.getFileFromS3("k");
    assert.deepEqual(got, { Body: Buffer.from([9, 8]), ContentType: "image/webp" });

    s3SendMock = async () => ({ ContentType: "image/webp" });
    assert.equal(await s3Client.getFileFromS3("k"), null);

    s3SendMock = async () => ({
      ContentType: "image/webp",
      Body: { transformToByteArray: async () => new Uint8Array(0) },
    });
    assert.equal(await s3Client.getFileFromS3("k"), null);

    s3SendMock = async () => ({
      ContentType: "image/webp",
      ContentLength: 10 * 1024 * 1024 + 1,
      Body: { transformToByteArray: async () => { throw new Error("should not read oversized object"); } },
    });
    assert.equal(await s3Client.getFileFromS3("k-too-big-header"), null);

    s3SendMock = async () => ({
      ContentType: "image/webp",
      Body: { transformToByteArray: async () => new Uint8Array(10 * 1024 * 1024 + 1) },
    });
    assert.equal(await s3Client.getFileFromS3("k-too-big-body"), null);

    s3SendMock = async () => ({
      Body: { transformToByteArray: async () => Uint8Array.from([1]) },
    });
    assert.equal(await s3Client.getFileFromS3("k"), null);

    s3SendMock = async () => { throw { name: "NotFound" }; };
    assert.equal(await s3Client.getFileFromS3("k"), null);

    s3SendMock = async () => { throw new Error("network"); };
    assert.equal(await s3Client.getFileFromS3("k"), null);

    // deleteFileFromS3: success & error
    s3SendMock = async () => ({});
    assert.equal(await s3Client.deleteFileFromS3("k"), true);
    s3SendMock = async () => { throw new Error("del fail"); };
    assert.equal(await s3Client.deleteFileFromS3("k"), false);

    // Verify S3 abort timer callback executes when command times out
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
      let aborted = false;
      let onSendStarted;
      const sendStarted = new Promise(resolve => { onSendStarted = resolve; });
      s3SendMock = (_cmd, { abortSignal }) => {
        onSendStarted();
        return new Promise((_res, rej) => {
          abortSignal.addEventListener("abort", () => {
            aborted = true;
            rej(new Error("s3 aborted"));
          });
        });
      };
      const deletePromise = s3Client.deleteFileFromS3("k");
      await sendStarted;
      t.mock.timers.tick(3_000);
      assert.equal(await deletePromise, false);
      assert.equal(aborted, true);
    } finally {
      t.mock.timers.reset();
    }
  } finally {
    s3SendMock = async () => ({});
    console.error = origError;
  }
});

test("root and purge routes enforce auth, validate input, purge caches, and report errors", async () => {
  const rootRes = mockRes();
  await rootRoute({}, rootRes);
  assert.equal(rootRes.statusCode, 200);
  assert.equal(rootRes.body, "");

  const origAdmin = process.env.ADMIN_AUTH;
  const origError = console.error;
  const origLog = console.log;
  const errorCalls = [];
  console.error = (...args) => { errorCalls.push(args); };
  console.log = () => {};
  try {
    // Fail-closed when ADMIN_AUTH is unset or whitespace-only (rejects "Llama undefined")
    delete process.env.ADMIN_AUTH;
    for (const auth of ["Llama undefined", "Llama ", undefined]) {
      const res = mockRes();
      await purgeRoute({ headers: { authorization: auth }, body: { urls: ["https://icons.llamao.fi/a"] } }, res);
      assert.equal(res.statusCode, 503);
      assert.equal(res.body, "ADMIN AUTH NOT CONFIGURED");
    }
    process.env.ADMIN_AUTH = "   ";
    const blankRes = mockRes();
    await purgeRoute({ headers: { authorization: "Llama    " }, body: { urls: ["https://icons.llamao.fi/a"] } }, blankRes);
    assert.equal(blankRes.statusCode, 503);

    process.env.ADMIN_AUTH = "secret-token";
    errorCalls.length = 0;

    // Unauthorized (missing req/headers/wrong auth) & verify raw Authorization header is NEVER logged
    for (const req of [undefined, {}, { headers: { authorization: "Llama leaked-credential-123" } }]) {
      const res = mockRes();
      await purgeRoute(req, res);
      assert.equal(res.statusCode, 403);
      assert.equal(res.body, "UNAUTHORIZED");
    }
    assert(!JSON.stringify(errorCalls).includes("leaked-credential-123"), "raw Authorization header must never be logged");

    const authHeaders = { authorization: "Llama secret-token" };
    // Missing/invalid/empty urls
    for (const body of [undefined, {}, { urls: "not-array" }, { urls: [] }]) {
      const res = mockRes();
      await purgeRoute({ headers: authHeaders, body }, res);
      assert.equal(res.statusCode, 400);
      assert.equal(res.body, "MISSING URL");
    }

    // Non-string, empty, non-https, credentialed, whitespace-padded, sparse, or oversized urls are rejected with 400
    let cfCalledForBad = false;
    purgeCloudflareCacheMock = async () => {
      cfCalledForBad = true;
      return true;
    };
    const sparseUrls = new Array(2);
    sparseUrls[0] = "https://icons.llamao.fi/a";
    for (const badUrls of [
      [null, 123, {}],
      [Object.create(null)],
      [""],
      ["   "],
      ["not-a-url"],
      ["http://icons.llamao.fi/a"],
      ["https://user:pass@icons.llamao.fi/a"],
      [" https://icons.llamao.fi/a "],
      [`https://icons.llamao.fi/${"a".repeat(2040)}`],
      sparseUrls,
      Array.from({ length: 31 }, (_, i) => `https://icons.llamao.fi/${i}`),
    ]) {
      const res = mockRes();
      await purgeRoute({ headers: authHeaders, body: { urls: badUrls } }, res);
      assert.equal(res.statusCode, 400);
      assert.equal(res.body, "BAD REQUEST");
    }
    assert.equal(cfCalledForBad, false);

    // sanitizeLogValue safely handles null/undefined, null-prototype objects, and throwing toString()
    const { sanitizeLogValue } = require(path.join(distRoot, "utils", "admin-auth.js"));
    assert.equal(sanitizeLogValue(null), "");
    assert.equal(sanitizeLogValue(undefined), "");
    assert.equal(sanitizeLogValue(Object.create(null)), "[unstringifiable]");
    assert.equal(sanitizeLogValue({ toString: null, valueOf: null }), "[unstringifiable]");
    assert.equal(sanitizeLogValue({ toString() { throw new Error("boom"); } }), "[unstringifiable]");

    // Success (with a null cache key filtered out, e.g., root path URL)
    const deletedKeys = [];
    deleteFileFromS3AndCacheMock = async key => {
      deletedKeys.push(key);
      return true;
    };
    getCacheKeyFromUrlMock = url => (url.endsWith("/") ? null : `key:${url}`);
    purgeCloudflareCacheMock = async () => true;
    const okRes = mockRes();
    await purgeRoute({ headers: authHeaders, body: { urls: ["https://icons.llamao.fi/a", "https://icons.llamao.fi/"] } }, okRes);
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body, "DONE");
    assert.deepEqual(deletedKeys, ["key:https://icons.llamao.fi/a"]);

    // Non-CF failure -> 500
    deleteFileFromS3AndCacheMock = async () => false;
    const s3FailRes = mockRes();
    await purgeRoute({ headers: authHeaders, body: { urls: ["https://icons.llamao.fi/a"] } }, s3FailRes);
    assert.equal(s3FailRes.statusCode, 500);
    assert.equal(s3FailRes.body, "ERROR");

    // CF failure -> 500
    deleteFileFromS3AndCacheMock = async () => true;
    purgeCloudflareCacheMock = async () => false;
    const cfFailRes = mockRes();
    await purgeRoute({ headers: authHeaders, body: { urls: ["https://icons.llamao.fi/a"] } }, cfFailRes);
    assert.equal(cfFailRes.statusCode, 500);
    assert.equal(cfFailRes.body, "ERROR");

    // Exception -> 500 & static format string prevents %j / newline log forging
    errorCalls.length = 0;
    purgeCloudflareCacheMock = async () => { throw new Error("cf boom"); };
    const throwRes = mockRes();
    await purgeRoute({ headers: authHeaders, body: { urls: ["https://icons.llamao.fi/%j%0d%0aforged"] } }, throwRes);
    assert.equal(throwRes.statusCode, 500);
    assert.equal(throwRes.body, "ERROR");
    assert.equal(errorCalls[0][0], "[error] [purge] %s");
    assert(!String(errorCalls[0][1]).includes("\n"));
    assert(errorCalls[0][2] instanceof Error);
  } finally {
    deleteFileFromS3AndCacheMock = async () => true;
    purgeCloudflareCacheMock = async () => true;
    getCacheKeyFromUrlMock = url => (url.startsWith("https://") ? `key:${url}` : null);
    console.error = origError;
    console.log = origLog;
    if (origAdmin === undefined) delete process.env.ADMIN_AUTH;
    else process.env.ADMIN_AUTH = origAdmin;
  }
});
