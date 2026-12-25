import {ICON_STROKE_WIDTH, toSvg, type IconDefinition, type IconPaint} from '../core/index.js';

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const NON_ASCII = /[^\x00-\x7f]/;
const DEFAULT_PAINT: IconPaint = {color: '#000000'};
const paintScratch: IconPaint = {};

function encodeBase64(bytes: string): string {
  const len = bytes.length;
  const out: number[] = new Array(Math.ceil(len / 3) * 4);
  const code = (index: number) => BASE64_ALPHABET.charCodeAt(index);
  for (let i = 0, j = 0; i < len; i += 3) {
    const a = bytes.charCodeAt(i), hasB = i + 1 < len, hasC = i + 2 < len;
    const bits = (a << 16) | ((hasB ? bytes.charCodeAt(i + 1) : 0) << 8) | (hasC ? bytes.charCodeAt(i + 2) : 0);
    out[j++] = code((bits >>> 18) & 63);
    out[j++] = code((bits >>> 12) & 63);
    out[j++] = hasB ? code((bits >>> 6) & 63) : 61;
    out[j++] = hasC ? code(bits & 63) : 61;
  }
  let encoded = '';
  for (let i = 0; i < out.length; i += 8192) encoded += String.fromCharCode.apply(null, out.slice(i, i + 8192));
  return encoded;
}

// Android Expo Image's data-URL loader expects base64, not percent-encoded SVG.
// Prefer native btoa (Hermes/RN 0.81+, browsers, Node) with a portable fallback.
function toDataUri(definition: IconDefinition, paint: IconPaint): string {
  const svg = toSvg(definition, paint);
  const bytes = NON_ASCII.test(svg)
    ? encodeURIComponent(svg).replace(/%([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    : svg;
  const btoaFn = (globalThis as {btoa?: (data: string) => string}).btoa;
  return `data:image/svg+xml;base64,${typeof btoaFn === 'function' ? btoaFn(bytes) : encodeBase64(bytes)}`;
}

const LIMIT = 256;
type Source = Readonly<{uri: string}>;
type Linecap = NonNullable<IconPaint['strokeLinecap']>;
type Linejoin = NonNullable<IconPaint['strokeLinejoin']>;
// Default sources live only as long as their imported definitions. They must not
// evict one another when a screen renders more icons than the variant limit.
const defaults = new WeakMap<IconDefinition, Source>();
const identities = new WeakMap<IconDefinition, number>();
let nextIdentity = 0;
const sources = new Map<string, Source>();
let lastKey = '';
let lastSource: Source | undefined;

function defaultSource(definition: IconDefinition): Source {
  let source = defaults.get(definition);
  if (!source) {
    source = Object.freeze({uri: toDataUri(definition, DEFAULT_PAINT)});
    defaults.set(definition, source);
  }
  return source;
}

const toPaint = (value: unknown, fallback: string): string => {
  if (typeof value === 'string') return value;
  if (value == null) return fallback;
  try {
    return String(value);
  } catch {
    return fallback;
  }
};

/** Allocation-free positional entry for native icon renders. */
export function resolveIconSource(
  definition: IconDefinition,
  color: string,
  fill: string,
  strokeWidth: number,
  strokeLinecap: Linecap,
  strokeLinejoin: Linejoin,
): Source {
  const safeColor = toPaint(color, '#000000');
  const safeFill = toPaint(fill, 'none');
  const safeStroke = typeof strokeWidth === 'number' ? strokeWidth : Number.NaN;
  const safeCap = (typeof strokeLinecap === 'string' ? strokeLinecap : '') as Linecap;
  const safeJoin = (typeof strokeLinejoin === 'string' ? strokeLinejoin : '') as Linejoin;
  const defaultStroke = definition.strokeWidth ?? ICON_STROKE_WIDTH;
  if (safeColor === '#000000' && safeFill === 'none' && safeStroke === defaultStroke
    && safeCap === 'round' && safeJoin === 'round') {
    return defaultSource(definition);
  }
  let identity = identities.get(definition);
  if (identity === undefined) identities.set(definition, identity = nextIdentity++);
  // Cache hits serialize only paint, never the SVG geometry.
  const key = `${identity}|${safeStroke}|${safeCap}|${safeJoin}|${safeColor.length}:${safeColor}|${safeFill}`;
  if (key === lastKey) return lastSource!;
  let source = sources.get(key);
  if (source) {
    sources.delete(key);
  } else {
    paintScratch.color = safeColor;
    paintScratch.fill = safeFill;
    paintScratch.strokeWidth = safeStroke;
    paintScratch.strokeLinecap = safeCap;
    paintScratch.strokeLinejoin = safeJoin;
    source = Object.freeze({uri: toDataUri(definition, paintScratch)});
    if (sources.size >= LIMIT) sources.delete(sources.keys().next().value!);
  }
  sources.set(key, source);
  lastKey = key;
  return lastSource = source;
}

/** Reuse the default source per definition; bound customized paint to 256 variants. */
export function iconSource(definition: IconDefinition, paint?: IconPaint): Source {
  if (!paint) return defaultSource(definition);
  return resolveIconSource(
    definition,
    paint.color ?? '#000000',
    paint.fill ?? 'none',
    paint.strokeWidth ?? definition.strokeWidth ?? ICON_STROKE_WIDTH,
    paint.strokeLinecap ?? 'round',
    paint.strokeLinejoin ?? 'round',
  );
}
