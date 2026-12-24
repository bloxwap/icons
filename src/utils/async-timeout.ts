import dns from "dns";
import net from "net";

export const COINGECKO_ALLOWED_HOSTS: ReadonlySet<string> = new Set(["assets.coingecko.com"]);
const DEFAULT_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_JSON_BYTES = 20 * 1024 * 1024;

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string }>>;

export interface SafeFetchOptions {
  allowedHosts?: ReadonlySet<string>;
  maxBytes?: number;
  lookup?: DnsLookupFn;
}

export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TimeoutError";
  }
}

const isPrivateOrReservedIpv4 = (ip: string): boolean => {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
  if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  return false;
};

const expandIpv6 = (rawIp: string): number[] | null => {
  const zoneIndex = rawIp.indexOf("%");
  const ip = (zoneIndex === -1 ? rawIp : rawIp.slice(0, zoneIndex)).toLowerCase();
  const parts = ip.split("::");
  if (parts.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (side === "") return [];
    const segments = side.split(":");
    const out: number[] = [];
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (seg.includes(".")) {
        if (i !== segments.length - 1 || net.isIP(seg) !== 4) return null;
        const octets = seg.split(".").map(Number);
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(seg)) return null;
        out.push(Number.parseInt(seg, 16));
      }
    }
    return out;
  };

  const left = parseSide(parts[0]);
  if (!left) return null;
  if (parts.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parseSide(parts[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
};

export const isPrivateOrReservedIp = (rawIp: string): boolean => {
  if (typeof rawIp !== "string") return true;
  const ip = rawIp.startsWith("[") && rawIp.endsWith("]") ? rawIp.slice(1, -1) : rawIp;
  const zoneIndex = ip.indexOf("%");
  const cleanIp = zoneIndex === -1 ? ip : ip.slice(0, zoneIndex);
  const family = net.isIP(cleanIp);
  if (family === 4) {
    return isPrivateOrReservedIpv4(cleanIp);
  }
  if (family !== 6) {
    return true;
  }
  const groups = expandIpv6(cleanIp);
  if (!groups) return true;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;

  // Unspecified (::), loopback (::1), IPv4-compatible (::/96)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return true;
  // IPv4-mapped (::ffff:0:0/96)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    const mappedIpv4 = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
    return isPrivateOrReservedIpv4(mappedIpv4);
  }
  // IPv4-translated (::ffff:0:0:0/96, RFC 2765)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) return true;
  // NAT64 well-known (64:ff9b::/96) & local-use (64:ff9b:1::/48, RFC 8215)
  if (g0 === 0x0064 && g1 === 0xff9b && ((g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) || g2 === 0x0001)) return true;
  // Discard-only (100::/64)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
  // Teredo (2001:0::/32), Benchmarking (2001:2::/48), ORCHID/ORCHIDv2 (2001:10::/28, 2001:20::/28), Documentation (2001:db8::/32)
  if (
    g0 === 0x2001 &&
    (g1 === 0x0000 ||
      (g1 === 0x0002 && g2 === 0) ||
      (g1 & 0xfff0) === 0x0010 ||
      (g1 & 0xfff0) === 0x0020 ||
      g1 === 0x0db8)
  ) {
    return true;
  }
  // 6to4 (2002::/16)
  if (g0 === 0x2002) return true;
  // Documentation (3fff::/20, RFC 9637)
  if (g0 === 0x3fff && (g1 & 0xf000) === 0) return true;
  // Unique Local Address (fc00::/7)
  if ((g0 & 0xfe00) === 0xfc00) return true;
  // Link-local (fe80::/10) & deprecated site-local (fec0::/10)
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) return true;
  // Multicast (ff00::/8)
  if ((g0 & 0xff00) === 0xff00) return true;

  return false;
};

const defaultDnsLookup: DnsLookupFn = (hostname: string) =>
  dns.promises.lookup(hostname, { all: true, verbatim: true });

export const parseSafeRemoteUrl = (rawUrl: string, allowedHosts?: ReadonlySet<string>): URL => {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid remote URL");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Only HTTPS remote URLs are allowed");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Remote URL credentials are not allowed");
  }
  if (parsed.port !== "") {
    throw new Error("Non-default remote URL ports are not allowed");
  }
  const hostname = parsed.hostname.toLowerCase();
  const bareHost = hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
  const normalizedHost = bareHost.replace(/\.+$/, "");
  if (
    !normalizedHost ||
    normalizedHost === "localhost" ||
    normalizedHost.endsWith(".localhost") ||
    normalizedHost.endsWith(".local") ||
    normalizedHost.endsWith(".internal")
  ) {
    throw new Error("Blocked remote host");
  }
  if (allowedHosts && !allowedHosts.has(hostname)) {
    throw new Error("Remote host is not allowed");
  }
  if (net.isIP(bareHost) !== 0 && isPrivateOrReservedIp(bareHost)) {
    throw new Error("Blocked private or reserved IP address");
  }
  return parsed;
};

export const isAllowedCoinGeckoUrl = (rawUrl: string): boolean => {
  try {
    parseSafeRemoteUrl(rawUrl, COINGECKO_ALLOWED_HOSTS);
    return true;
  } catch {
    return false;
  }
};

const assertPublicHostname = async (hostname: string, lookup: DnsLookupFn = defaultDnsLookup): Promise<void> => {
  const bareHost = hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
  if (net.isIP(bareHost) !== 0) {
    if (isPrivateOrReservedIp(bareHost)) {
      throw new Error("Blocked private or reserved IP address");
    }
    return;
  }
  const records = await lookup(bareHost);
  if (!records || records.length === 0) {
    throw new Error("DNS resolution returned no addresses");
  }
  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error("Blocked private or reserved IP address");
    }
  }
};

const assertValidMaxBytes = (maxBytes: number): void => {
  if (typeof maxBytes !== "number" || !Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new RangeError("maxBytes must be a positive finite number");
  }
};

const assertContentLengthWithinLimit = async (response: Response, maxBytes: number): Promise<void> => {
  const contentLengthHeader = response.headers?.get?.("content-length");
  if (contentLengthHeader !== null && contentLengthHeader !== undefined) {
    const contentLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await response.body?.cancel?.().catch(() => {});
      throw new Error(`Response exceeds maximum allowed size of ${maxBytes} bytes`);
    }
  }
};

const readBoundedResponseBuffer = async (response: Response, maxBytes: number): Promise<Buffer> => {
  assertValidMaxBytes(maxBytes);
  await assertContentLengthWithinLimit(response, maxBytes);

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Response exceeds maximum allowed size of ${maxBytes} bytes`);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, totalBytes);
  }

  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength > maxBytes) {
    throw new Error(`Response exceeds maximum allowed size of ${maxBytes} bytes`);
  }
  return Buffer.from(arrayBuffer);
};

export const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> => {
  let timeout: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      reject(new TimeoutError(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
};

export const fetchJsonWithTimeout = async <T>(
  url: string,
  timeoutMs: number,
  options?: SafeFetchOptions,
): Promise<T> => {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_JSON_BYTES;
  assertValidMaxBytes(maxBytes);
  const parsed = parseSafeRemoteUrl(url, options?.allowedHosts);
  await assertPublicHostname(parsed.hostname, options?.lookup);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(parsed.href, { signal: controller.signal, redirect: "error" });
    if (!response.ok) {
      throw new Error(`Request failed with ${response.status} for ${parsed.origin}${parsed.pathname}`);
    }
    if (
      (response.body && typeof response.body.getReader === "function") ||
      typeof response.arrayBuffer === "function"
    ) {
      const buffer = await readBoundedResponseBuffer(response, maxBytes);
      return JSON.parse(buffer.toString("utf8")) as T;
    }
    await assertContentLengthWithinLimit(response, maxBytes);
    if (typeof response.text === "function") {
      const text = await response.text();
      if (Buffer.byteLength(text, "utf8") > maxBytes) {
        throw new Error(`Response exceeds maximum allowed size of ${maxBytes} bytes`);
      }
      return JSON.parse(text) as T;
    }
    const parsedJson = (await response.json()) as T;
    const serialized = JSON.stringify(parsedJson);
    if (serialized !== undefined && Buffer.byteLength(serialized, "utf8") > maxBytes) {
      throw new Error(`Response exceeds maximum allowed size of ${maxBytes} bytes`);
    }
    return parsedJson;
  } finally {
    clearTimeout(timeout);
  }
};

export const fetchBufferWithTimeout = async (
  url: string,
  timeoutMs: number,
  options?: SafeFetchOptions,
): Promise<{ buffer: Buffer; contentType: string | null; responseUrl: string; ok: boolean; status: number }> => {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_IMAGE_BYTES;
  assertValidMaxBytes(maxBytes);
  const parsed = parseSafeRemoteUrl(url, options?.allowedHosts);
  await assertPublicHostname(parsed.hostname, options?.lookup);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(parsed.href, { signal: controller.signal, redirect: "error" });
    if (!response.ok) {
      return {
        buffer: Buffer.alloc(0),
        contentType: response.headers.get("content-type"),
        responseUrl: response.url,
        ok: false,
        status: response.status,
      };
    }
    const buffer = await readBoundedResponseBuffer(response, maxBytes);
    return {
      buffer,
      contentType: response.headers.get("content-type"),
      responseUrl: response.url,
      ok: response.ok,
      status: response.status,
    };
  } finally {
    clearTimeout(timeout);
  }
};
