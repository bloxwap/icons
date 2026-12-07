import {registerHooks} from 'node:module';
import {performance} from 'node:perf_hooks';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {brotliCompressSync, constants as zlibConstants, gzipSync} from 'node:zlib';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'expo-image') {
      return {
        url: 'data:text/javascript,export function Image() { return null; }',
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const jsonMode = process.argv.includes('--json');

const core = await import('../dist/core/index.js');
const reactIcons = await import('../dist/react/index.js');
const nativeIcons = await import('../dist/native/index.js');
const {iconSource} = await import('../dist/native/source.js');
const {Check: checkDef} = await import('../dist/definitions/check.js');
const {ProFib: proFibDef} = await import('../dist/definitions/pro-fib.js');
const manifest = JSON.parse(readFileSync(join(packageRoot, 'dist/manifest.json'), 'utf8'));

const allDefs = await Promise.all(
  manifest.icons.map(async ({name, symbol}) => (await import(`../dist/definitions/${name}.js`))[symbol]),
);
const allReactComponents = manifest.icons.map(({symbol}) => reactIcons[symbol]);
const allNativeComponents = manifest.icons.map(({symbol}) => nativeIcons[symbol]);

let sink = 0;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function bench(name, fn, {iterations = 50_000, warmup = 5_000, samples = 5} = {}) {
  for (let i = 0; i < warmup; i++) sink ^= fn(i) ? 1 : 0;
  const durationsNs = [];
  for (let s = 0; s < samples; s++) {
    const start = performance.now();
    for (let i = 0; i < iterations; i++) sink ^= fn(i) ? 1 : 0;
    const elapsedMs = performance.now() - start;
    durationsNs.push((elapsedMs * 1e6) / iterations);
  }
  const nsPerOp = median(durationsNs);
  const opsPerSec = 1e9 / nsPerOp;
  return {name, nsPerOp: Number(nsPerOp.toFixed(1)), opsPerSec: Math.round(opsPerSec)};
}

function measureColdImport(entryPath, {mockExpo = false, runs = 5} = {}) {
  const entryUrl = pathToFileURL(join(packageRoot, 'dist', entryPath)).href;
  const hook = mockExpo
    ? `import {registerHooks} from 'node:module';registerHooks({resolve(s,c,n){return s==='expo-image'?{url:'data:text/javascript,export function Image(){}',shortCircuit:true}:n(s,c);}});`
    : '';
  const script = `${hook}const t=performance.now();await import(${JSON.stringify(entryUrl)});console.log((performance.now()-t).toFixed(3));`;
  const times = [];
  for (let i = 0; i < runs; i++) {
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {encoding: 'utf8'});
    times.push(Number.parseFloat(out.trim()));
  }
  return {entry: entryPath, medianMs: Number(median(times).toFixed(2)), minMs: Number(Math.min(...times).toFixed(2)), maxMs: Number(Math.max(...times).toFixed(2))};
}

function walkFiles(dir) {
  const list = [];
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) list.push(...walkFiles(full));
    else list.push(full);
  }
  return list;
}

function brotliSize(buffer) {
  return brotliCompressSync(buffer, {params: {[zlibConstants.BROTLI_PARAM_QUALITY]: 11}}).byteLength;
}

// 1. Core & Native source / toDataUri / LRU throughput
const unicodeDef = {name: 'unicode', body: '<text>✓</text>'};
let missCounter = 0;

// Pre-warm LRU with a hot key and 8 rotating keys
const hotPaint = {color: '#112233', strokeWidth: 2.5};
iconSource(checkDef, hotPaint);
const rotatingPaints = Array.from({length: 8}, (_, i) => ({color: `#${String(i).repeat(6)}`, strokeWidth: 2.25}));
for (const paint of rotatingPaints) iconSource(checkDef, paint);

function benchWithEnv(name, envPatch, fn, opts) {
  const saved = {};
  for (const key of Object.keys(envPatch)) {
    saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {value: envPatch[key], configurable: true, writable: true});
  }
  try {
    return bench(name, fn, opts);
  } finally {
    for (const key of Object.keys(envPatch)) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
      else delete globalThis[key];
    }
  }
}

const runtime = [];
runtime.push(bench('core.toSvg(Check, default)', () => core.toSvg(checkDef), {iterations: 100_000}));
runtime.push(bench('core.toDataUri(Check, default)', () => core.toDataUri(checkDef), {iterations: 50_000}));
runtime.push(bench('native.iconSource cold miss (Check ASCII, default env)', () => iconSource(checkDef, {color: `#${(++missCounter).toString(16).padStart(6, '0')}`}), {iterations: 20_000, warmup: 2_000}));
runtime.push(bench('native.iconSource cold miss (ProFib ASCII, default env)', () => iconSource(proFibDef, {color: `#${(++missCounter).toString(16).padStart(6, '0')}`}), {iterations: 20_000, warmup: 2_000}));
runtime.push(bench('native.iconSource cold miss (unicode non-ASCII)', () => iconSource(unicodeDef, {color: `#${(++missCounter).toString(16).padStart(6, '0')}`}), {iterations: 20_000, warmup: 2_000}));
runtime.push(benchWithEnv('native.iconSource cold miss (ProFib ASCII, btoa/Hermes env)', {Buffer: undefined}, () => iconSource(proFibDef, {color: `#${(++missCounter).toString(16).padStart(6, '0')}`}), {iterations: 20_000, warmup: 2_000}));
runtime.push(benchWithEnv('native.iconSource cold miss (ProFib ASCII, pure-JS fallback)', {Buffer: undefined, btoa: undefined}, () => iconSource(proFibDef, {color: `#${(++missCounter).toString(16).padStart(6, '0')}`}), {iterations: 10_000, warmup: 1_000}));

// Cold all 264 catalog defaults (fresh definitions cloned per sample so WeakMap always misses)
const coldCatalogDurations = [];
for (let s = 0; s < 5; s++) {
  const cloned = allDefs.map(def => ({...def}));
  const start = performance.now();
  for (const def of cloned) sink ^= iconSource(def, {}).uri.length;
  coldCatalogDurations.push(performance.now() - start);
}
const coldCatalogMs = Number(median(coldCatalogDurations).toFixed(3));
runtime.push({
  name: `native.iconSource cold all ${allDefs.length} defaults`,
  nsPerOp: Number(((coldCatalogMs * 1e6) / allDefs.length).toFixed(1)),
  opsPerSec: Math.round((allDefs.length / coldCatalogMs) * 1000),
  totalMs: coldCatalogMs,
});

// Re-populate default & LRU caches before warm hit benchmarks
iconSource(checkDef, {});
iconSource(checkDef, hotPaint);
for (const paint of rotatingPaints) iconSource(checkDef, paint);
iconSource(checkDef, hotPaint); // Ensure hotPaint is MRU

runtime.push(bench('native.iconSource warm hit (default WeakMap)', () => iconSource(checkDef, {}), {iterations: 200_000}));
runtime.push(bench('native.iconSource warm hit (custom LRU MRU)', () => iconSource(checkDef, hotPaint), {iterations: 200_000}));
runtime.push(bench('native.iconSource warm hit (custom LRU 8-key rotating)', i => iconSource(checkDef, rotatingPaints[i & 7]), {iterations: 200_000}));

// 2. React & React Native element creation throughput
const sharedNativeStyle = {opacity: 0.8};
const reactNativeBench = [];
reactNativeBench.push(bench('react.createElement(Check, default)', () => createElement(reactIcons.Check), {iterations: 200_000}));
reactNativeBench.push(bench('react.Check({}) direct call', () => reactIcons.Check({}), {iterations: 200_000}));
reactNativeBench.push(bench('react.Check({absoluteStrokeWidth: true})', () => reactIcons.Check({size: 20, color: '#00a860', absoluteStrokeWidth: true}), {iterations: 200_000}));
reactNativeBench.push(bench(`react.renderToStaticMarkup all ${allReactComponents.length} icons`, () => {
  let len = 0;
  for (const Icon of allReactComponents) len += renderToStaticMarkup(createElement(Icon)).length;
  return len;
}, {iterations: 20, warmup: 3}));
reactNativeBench.push(bench('native.Check({}) default render', () => nativeIcons.Check({}), {iterations: 200_000}));
reactNativeBench.push(bench('native.Check({size: 20, color}) tinted render', () => nativeIcons.Check({size: 20, color: '#00a860'}), {iterations: 200_000}));
reactNativeBench.push(bench('native.Check({size, color, strokeWidth, style}) custom', () => nativeIcons.Check({size: 20, color: '#00a860', strokeWidth: 2.5, style: sharedNativeStyle}), {iterations: 200_000}));
reactNativeBench.push(bench(`native.renderAll ${allNativeComponents.length} icons`, () => {
  let count = 0;
  for (const Icon of allNativeComponents) if (Icon({size: 20, color: '#ffffff'})) count++;
  return count;
}, {iterations: 500, warmup: 50}));

// 3. Cold ESM import times
const coldImports = [
  measureColdImport('core/index.js'),
  measureColdImport('react/check.js'),
  measureColdImport('react/index.js'),
  measureColdImport('native/check.js', {mockExpo: true}),
  measureColdImport('native/index.js', {mockExpo: true}),
];

// 4. esbuild bundle sizes
const bundleCases = [
  ['core/index.js', ['toSvg', 'toDataUri']],
  ['react/index.js', ['Check']],
  ['react/check.js', ['Check']],
  ['react/index.js', ['Check', 'Search', 'ChevronRight']],
  ['react/index.js', ['ProFib']],
  ['react/pro-fib.js', ['ProFib']],
  ['native/index.js', ['Check']],
  ['native/check.js', ['Check']],
  ['native/index.js', ['ProFib']],
  ['native/pro-fib.js', ['ProFib']],
];

const bundles = [];
for (const [entry, imports] of bundleCases) {
  const result = await build({
    stdin: {contents: `export {${imports.join(',')}} from './dist/${entry}';`, resolveDir: packageRoot},
    bundle: true,
    write: false,
    minify: true,
    format: 'esm',
    platform: 'neutral',
    external: ['react', 'expo-image'],
  });
  const code = Buffer.from(result.outputFiles[0].contents);
  bundles.push({
    entry,
    imports,
    minifiedBytes: code.byteLength,
    gzipBytes: gzipSync(code, {level: 9}).byteLength,
    brotliBytes: brotliSize(code),
  });
}

// 5. Catalog SVG & dist payload bytes
const svgFiles = walkFiles(join(packageRoot, 'svg')).filter(f => f.endsWith('.svg'));
let svgTotalRaw = 0;
let svgMaxBytes = 0;
const svgConcat = [];
for (const file of svgFiles) {
  const buf = readFileSync(file);
  svgTotalRaw += buf.byteLength;
  if (buf.byteLength > svgMaxBytes) svgMaxBytes = buf.byteLength;
  svgConcat.push(buf);
}
const allSvgBuffer = Buffer.concat(svgConcat);
const distFiles = walkFiles(join(packageRoot, 'dist'));
const distTotalBytes = distFiles.reduce((sum, file) => sum + statSync(file).size, 0);

const catalogPayload = {
  svgCount: svgFiles.length,
  svgTotalBytes: svgTotalRaw,
  svgGzipBytes: gzipSync(allSvgBuffer, {level: 9}).byteLength,
  svgBrotliBytes: brotliSize(allSvgBuffer),
  svgMeanBytes: Number((svgTotalRaw / svgFiles.length).toFixed(1)),
  svgMaxBytes,
  distFileCount: distFiles.length,
  distTotalBytes,
};

const report = {
  runtime,
  elements: reactNativeBench,
  coldImports,
  bundles,
  catalogPayload,
  sink: sink & 1,
};

if (jsonMode) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('\n=== @bloxwap/icons Benchmark Report ===');
  console.log(`Node ${process.version} (${process.platform}/${process.arch}) · ${manifest.icons.length} icons\n`);

  console.log('1. Core & Native Source / LRU Throughput');
  console.table(runtime.map(({name, nsPerOp, opsPerSec, totalMs}) => ({
    Benchmark: name,
    'ns/op': nsPerOp,
    'ops/s': opsPerSec.toLocaleString('en-US'),
    ...(totalMs !== undefined ? {'total ms': totalMs} : {}),
  })));

  console.log('2. React & React Native Element Creation');
  console.table(reactNativeBench.map(({name, nsPerOp, opsPerSec}) => ({
    Benchmark: name,
    'ns/op': nsPerOp,
    'ops/s': opsPerSec.toLocaleString('en-US'),
  })));

  console.log('3. Cold ESM Import Time (5-run median)');
  console.table(coldImports.map(({entry, medianMs, minMs, maxMs}) => ({
    Entry: entry,
    'median ms': medianMs,
    'min ms': minMs,
    'max ms': maxMs,
  })));

  console.log('4. esbuild Bundle Sizes (minified / gzip-9 / brotli-11)');
  console.table(bundles.map(({entry, imports, minifiedBytes, gzipBytes, brotliBytes}) => ({
    Entry: `${entry} {${imports.join(', ')}}`,
    'min B': minifiedBytes,
    'gzip B': gzipBytes,
    'brotli B': brotliBytes,
  })));

  console.log('5. Catalog SVG & Dist Payload');
  console.table([catalogPayload]);
}
