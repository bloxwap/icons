import {registerHooks} from 'node:module';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
import sharp from 'sharp';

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

const icons = await import('../dist/react/index.js');
const native = await import('../dist/native/index.js');
const {createIcon: createReactIcon, el: createReactEl} = await import('../dist/react/create-icon.js');
const {createIcon: createNativeIcon} = await import('../dist/native/create-icon.js');
const {toSvg, toDataUri} = await import('../dist/core/index.js');
const {iconSource, resolveIconSource} = await import('../dist/native/source.js');
const {Check: check} = await import('../dist/definitions/check.js');

const catalog = JSON.parse(readFileSync(new URL('../catalog.json', import.meta.url)));
const manifest = JSON.parse(readFileSync(new URL('../dist/manifest.json', import.meta.url)));
const packageRoot = fileURLToPath(new URL('..', import.meta.url));

const SHARP_BATCH_SIZE = 16;
let definitionsPromise;
function loadDefinitions() {
  return (definitionsPromise ??= Promise.all(
    manifest.icons.map(async ({name, symbol}) => [name, (await import(`../dist/definitions/${name}.js`))[symbol]]),
  ).then(entries => new Map(entries)));
}

async function runInBatches(items, batchSize, worker) {
  for (let i = 0; i < items.length; i += batchSize) {
    await Promise.all(items.slice(i, i + batchSize).map(worker));
  }
}

test('decorative and named web icons have distinct accessibility semantics, children, refs, and styles', () => {
  const hidden = renderToStaticMarkup(createElement(icons.Check, {size: 20}));
  assert.match(hidden, /aria-hidden="true"/);
  assert.match(hidden, /focusable="false"/);
  assert.match(hidden, /width="20" height="20"/);
  assert.equal(icons.Check.displayName, 'checkIcon');

  const named = renderToStaticMarkup(createElement(icons.Check, {'aria-label': 'Saved', color: '#008844'}));
  assert.match(named, /role="img"/);
  assert.match(named, /aria-label="Saved"/);
  assert.doesNotMatch(named, /aria-hidden/);

  const labelledBy = renderToStaticMarkup(createElement(icons.Check, {'aria-labelledby': 'save-heading'}));
  assert.match(labelledBy, /role="img"/);
  assert.match(labelledBy, /aria-labelledby="save-heading"/);
  assert.doesNotMatch(labelledBy, /aria-hidden/);

  const withChildren = renderToStaticMarkup(createElement(icons.Check, null, createElement('title', null, 'Done')));
  assert.match(withChildren, /<title>Done<\/title>/);

  const absNoStyle = icons.Check({size: '1em', absoluteStrokeWidth: true});
  const absNoStyleAgain = icons.Check({size: '2em', absoluteStrokeWidth: true});
  assert.equal(absNoStyle.props.style, absNoStyleAgain.props.style, 'reuses frozen non-scaling style object');
  assert(Object.isFrozen(absNoStyle.props.style));
  assert.match(renderToStaticMarkup(absNoStyle), /--bloxwap-icon-vector-effect:non-scaling-stroke/);

  const cssSized = renderToStaticMarkup(createElement(icons.Check, {size: '1em', absoluteStrokeWidth: true, className: 'status', style: {opacity: 0.5}}));
  assert.match(cssSized, /--bloxwap-icon-vector-effect:non-scaling-stroke/);
  assert.match(cssSized, /vector-effect="var\(--bloxwap-icon-vector-effect, none\)"/);
  assert.match(cssSized, /opacity:0.5/);
  assert.match(cssSized, /bloxwap-icon-check status/);

  const ref = {current: null};
  const withRef = icons.Check({ref});
  assert.equal(withRef.props.ref, ref);

  const customReactIcon = createReactIcon('custom', createElement('path', {d: 'M0 0'}));
  assert.equal(customReactIcon.displayName, 'customIcon');
  assert.match(renderToStaticMarkup(createElement(customReactIcon)), /stroke-width="2"/);

  // Calling a generated React icon with no arguments or el() with frozen props does not crash
  assert.match(renderToStaticMarkup(icons.Check()), /bloxwap-icon-check/);
  const frozenNode = createReactEl('path', Object.freeze({d: 'M0 0'}));
  assert.equal(frozenNode.props.vectorEffect, 'var(--bloxwap-icon-vector-effect, none)');
});

test('all aliases share their canonical component rather than duplicating artwork', () => {
  for (const [alias, canonical] of Object.entries(catalog.aliases)) assert.equal(icons[alias], icons[canonical]);
  assert.equal(manifest.icons.length, catalog.icons.length);
  const canonical = manifest.icons.filter(icon => !icon.aliasOf);
  assert.equal(new Set(canonical.map(icon => `${icon.strokeWidth}:${icon.sha256}`)).size, canonical.length);
  for (const icon of manifest.icons.filter(icon => icon.aliasOf)) {
    const target = manifest.icons.find(entry => entry.name === icon.aliasOf);
    assert.equal(icon.sha256, target.sha256);
    assert.equal(icon.strokeWidth, target.strokeWidth);
    assert.equal(icons[icon.symbol], icons[target.symbol]);
  }
});

test('serialization preserves paint, escapes all XML attribute entities, and rejects invalid widths and stroke caps/joins', () => {
  const svg = toSvg(check, {color: '#11aa33', strokeWidth: 3, fill: 'none', strokeLinecap: 'square', strokeLinejoin: 'bevel'});
  assert.match(svg, /stroke="#11aa33" stroke-width="3" stroke-linecap="square" stroke-linejoin="bevel"/);
  assert.equal(decodeURIComponent(toDataUri(check).split(',')[1]), toSvg(check));
  assert.equal(decodeURIComponent(toDataUri(check, {color: '#123456'}).split(',')[1]), toSvg(check, {color: '#123456'}));
  const escaped = toSvg(check, {color: `'"<>&`, fill: `'&"<>`});
  assert.match(escaped, /color="&apos;&quot;&lt;&gt;&amp;"/);
  assert.match(escaped, /fill="&apos;&amp;&quot;&lt;&gt;"/);
  assert.match(escaped, /stroke="&apos;&quot;&lt;&gt;&amp;"/);
  assert.match(toSvg(check, {strokeWidth: 0}), /stroke-width="0"/);
  for (const strokeWidth of [NaN, Infinity, -Infinity, -1]) assert.throws(() => toSvg(check, {strokeWidth}), RangeError);
  for (const strokeLinecap of ['butt', 'round', 'square']) {
    assert.match(toSvg(check, {strokeLinecap}), new RegExp(`stroke-linecap="${strokeLinecap}"`));
  }
  for (const strokeLinejoin of ['miter', 'round', 'bevel']) {
    assert.match(toSvg(check, {strokeLinejoin}), new RegExp(`stroke-linejoin="${strokeLinejoin}"`));
  }
  for (const bad of ['round"><script>alert(1)</script><g x="', 'round" onload="alert(1)', '', 'invalid', 'ROUND']) {
    assert.throws(() => toSvg(check, {strokeLinecap: bad}), RangeError);
    assert.throws(() => toSvg(check, {strokeLinejoin: bad}), RangeError);
    assert.throws(() => toDataUri(check, {strokeLinecap: bad}), RangeError);
    assert.throws(() => toDataUri(check, {strokeLinejoin: bad}), RangeError);
  }

  // Lone UTF-16 surrogates are sanitized to U+FFFD while valid surrogate pairs are preserved
  const withSurrogates = toSvg(check, {color: '\uD800\uD83D\uDD25\uDC00'});
  assert.match(withSurrogates, /color="\uFFFD🔥\uFFFD"/);
  assert.equal(decodeURIComponent(toDataUri(check, {color: '\uD800'}).split(',')[1]), toSvg(check, {color: '\uD800'}));
  assert.equal(decodeNativeSvg(iconSource(check, {color: '\uD800'}).uri), toSvg(check, {color: '\uD800'}));

  // Non-string runtime paint values are coerced & escaped safely without throwing TypeError
  const coerced = toSvg(check, {color: {toString: () => '<x>'}, fill: null});
  assert.match(coerced, /color="&lt;x&gt;" fill="none" stroke="&lt;x&gt;"/);
  assert.match(toSvg(check, {color: null}), /color="currentColor"/);
  assert.match(toSvg(check, {color: Object.create(null), fill: Symbol('x')}), /color="" fill="Symbol\(x\)"/);

  // XML 1.0 illegal C0 control characters are stripped so XML/SVG parsers (Sharp/librsvg) never crash
  const withControls = toSvg(check, {color: '#000000\x00\x01\x08\x0b\x0c\x0e\x1f', fill: 'none\x00'});
  assert.match(withControls, /color="#000000" fill="none" stroke="#000000"/);

  // Invalid definitions and non-number strokeWidth are rejected cleanly
  for (const badDef of [null, undefined, {}, {name: 'x'}, {name: 'x', body: null}, {name: 'x', body: 123}]) {
    assert.throws(() => toSvg(badDef), TypeError);
  }
  assert.throws(() => toSvg(check, {strokeWidth: '2'}), RangeError);
});

test('native sources encode ASCII and non-ASCII SVG via btoa and portable base64 fallback', () => {
  const unicodeDef = {name: 'unicode', body: '<text>✓ é</text>'};
  const source = iconSource(unicodeDef);
  assert.match(decodeNativeSvg(source.uri), /<text>✓ é<\/text>/);
  assert.equal(iconSource(unicodeDef), source, 'default WeakMap hit when paint is omitted');

  // Exercise portable base64 fallback (minimal JS runtime without global btoa) across all mod-3 lengths + non-ASCII
  const origBtoa = Object.getOwnPropertyDescriptor(globalThis, 'btoa');
  Object.defineProperty(globalThis, 'btoa', {value: undefined, configurable: true, writable: true});
  try {
    for (const [label, body] of [
      ['mod0', '<path d="M0 0"/>'],
      ['mod1', '<path d="M0 0h1"/>'],
      ['mod2', '<path d="M0 0h12"/>'],
      ['unicode', '<text>✓ é</text>'],
    ]) {
      const def = {name: `fallback-${label}`, body};
      const fallback = iconSource(def, {color: '#112233'});
      assert.equal(decodeNativeSvg(fallback.uri), toSvg(def, {color: '#112233'}), label);
    }
  } finally {
    if (origBtoa) Object.defineProperty(globalThis, 'btoa', origBtoa);
    else delete globalThis.btoa;
  }
});

test('native sources reuse MRU and non-MRU LRU entries and evict oldest after 256 custom variants', () => {
  const first = iconSource(check, {color: '#ff0000', strokeWidth: 2});
  // Immediate MRU hit (key === lastKey fast path)
  assert.equal(first, iconSource(check, {strokeWidth: 2, color: '#ff0000'}));
  assert(Object.isFrozen(first));

  const second = iconSource(check, {color: '#00ff00'});
  assert.notEqual(first.uri, second.uri);

  // Non-MRU LRU hit promotes `first` back to MRU (key !== lastKey && sources.get(key) hit)
  assert.equal(first, iconSource(check, {color: '#ff0000', strokeWidth: 2}));

  // 255 new variants should keep `first` alive (just promoted), while evicting `second`
  for (let i = 0; i < 255; i++) iconSource(check, {color: `rgb(${i % 256},${Math.floor(i / 256)},1)`});
  assert.equal(first, iconSource(check, {color: '#ff0000', strokeWidth: 2}), 'promoted entry survives 255 inserts');

  // 256 more variants evict `first`
  for (let i = 0; i < 256; i++) iconSource(check, {color: `rgb(${i % 256},${Math.floor(i / 256)},2)`});
  assert.notEqual(first, iconSource(check, {color: '#ff0000', strokeWidth: 2}));

  // Direct positional helper covers default, custom caps/joins, and non-string/null/unstringifiable paint coercion
  const customCaps = resolveIconSource(check, '#000000', 'none', 2, 'butt', 'miter');
  assert.match(decodeNativeSvg(customCaps.uri), /stroke-linecap="butt" stroke-linejoin="miter"/);
  assert.equal(resolveIconSource(check, '#000000', 'none', 2, 'round', 'round'), iconSource(check));
  assert.equal(resolveIconSource(check, null, null, 2, 'round', 'round'), iconSource(check));
  assert.equal(resolveIconSource(check, Object.create(null), Object.create(null), 2, 'round', 'round'), iconSource(check));
  const coercedSource = resolveIconSource(check, {toString: () => '#123'}, {toString: () => '#456'}, 2, 'round', 'round');
  assert.match(decodeNativeSvg(coercedSource.uri), /color="#123" fill="#456"/);
  assert.throws(() => resolveIconSource(check, '#000000', 'none', '2', 'round', 'round'), RangeError);
  assert.throws(() => resolveIconSource(check, '#000000', 'none', -1, 'round', 'round'), RangeError);
  assert.throws(() => resolveIconSource(check, '#000000', 'none', 2, Symbol('cap'), 'round'), RangeError);
  assert.throws(() => resolveIconSource(check, '#000000', 'none', 2, 'round', Object.create(null)), RangeError);
});

test('default native sources survive full-catalog rerenders and custom paint churn', async () => {
  const definitionsByName = await loadDefinitions();
  const definitions = manifest.icons.map(({name}) => definitionsByName.get(name));
  const first = definitions.map(definition => iconSource(definition, {}));
  for (let i = 0; i < 300; i++) iconSource(check, {strokeWidth: i / 100});
  for (const [index, definition] of definitions.entries()) {
    assert.equal(iconSource(definition, {color: '#000000', strokeWidth: definition.strokeWidth ?? 2}), first[index], definition.name);
  }
});

test('native source keys distinguish chart defaults from explicit stroke widths', async () => {
  const {ProFib} = await import('../dist/definitions/pro-fib.js');
  const defaultSource = iconSource(ProFib, {});
  const explicitSource = iconSource(ProFib, {strokeWidth: 2});
  assert.notEqual(defaultSource, explicitSource);
  assert.match(decodeNativeSvg(defaultSource.uri), /stroke-width="1.5"/);
  assert.match(decodeNativeSvg(explicitSource.uri), /stroke-width="2"/);
  assert.equal(iconSource(ProFib, {strokeWidth: 1.5}), defaultSource);
  const sameGeometry = {...ProFib, strokeWidth: 3};
  assert.match(decodeNativeSvg(iconSource(sameGeometry, {}).uri), /stroke-width="3"/);
});

test('native icons produce one image view with full tint, fill, dimension, style, and a11y coverage', () => {
  for (const entry of manifest.icons) {
    const element = native[entry.symbol]({size: 20, color: '#abcdef', strokeWidth: 2.5});
    assert.equal(element.type.name, 'Image');
    assert.equal(element.props.children, undefined);
    assert.equal(element.props.accessible, false);
    assert.equal(element.props.accessibilityRole, undefined);
    assert.equal(element.props.accessibilityElementsHidden, true);
    assert.equal(element.props.importantForAccessibility, 'no-hide-descendants');
    assert.equal(element.props.cachePolicy, 'memory');
    assert.equal(element.props.transition, 0);
    assert.equal(element.props.tintColor, '#abcdef');
    assert.match(decodeNativeSvg(element.props.source.uri), /stroke="#000000" stroke-width="2.5"/);
    assert.deepEqual(element.props.style, {width: 20, height: 20, flexShrink: 0});
    assert(Object.isFrozen(element.props.style));
  }

  // Referential equality on square boxStyle & custom style array merging
  const sq1 = native.Check({size: 24});
  const sq2 = native.Check({});
  assert.equal(sq1.props.style, sq2.props.style, 'square base style object is reused');
  const customStyle = {opacity: 0.5};
  const withStyle = native.Check({size: 24, style: customStyle});
  assert.deepEqual(withStyle.props.style, [sq1.props.style, customStyle]);

  // Exercise MAX_SIZE_STYLES (64) cap so bounded cache does not grow unboundedly
  for (let size = 1; size <= 70; size++) {
    const el = native.Check({size});
    assert.deepEqual(el.props.style, {width: size, height: size, flexShrink: 0});
  }

  // Non-square width !== height with and without absoluteStrokeWidth
  const rect = native.Check({width: 48, height: 12, absoluteStrokeWidth: true, strokeLinecap: 'square', strokeLinejoin: 'bevel'});
  assert.deepEqual(rect.props.style, {width: 48, height: 12, flexShrink: 0});
  assert.match(decodeNativeSvg(rect.props.source.uri), /stroke-width="4" stroke-linecap="square" stroke-linejoin="bevel"/);

  // Named / accessible icon
  const named = native.Check({accessibilityLabel: 'Saved', size: 12, absoluteStrokeWidth: true, testID: 'saved'});
  assert.equal(named.props.accessible, true);
  assert.equal(named.props.accessibilityRole, 'image');
  assert.equal(named.props.accessibilityElementsHidden, false);
  assert.equal(named.props.importantForAccessibility, 'yes');
  assert.equal(named.props.testID, 'saved');
  assert.match(decodeNativeSvg(named.props.source.uri), /stroke-width="4"/);

  // Invalid dimensions, strokeWidth, or stroke caps/joins return null instead of crashing render
  for (const invalid of [
    {size: 0}, {size: -4}, {size: NaN}, {size: Infinity},
    {width: 24, height: 0}, {width: 0, height: 24},
    {width: 24, height: -1}, {width: 24, height: NaN}, {width: 24, height: Infinity},
    {size: 1e-308, absoluteStrokeWidth: true},
    {strokeWidth: -1}, {strokeWidth: NaN}, {strokeWidth: '2'},
    {strokeLinecap: 'invalid'}, {strokeLinejoin: 'invalid'},
  ]) {
    assert.equal(native.Check(invalid), null, JSON.stringify(invalid));
  }

  // Calling with no args or null stroke props preserves defaults (never invisible stroke-width="0" or LRU churn)
  assert.equal(native.Check().type.name, 'Image');
  const nullStrokeAbs = native.Check({strokeWidth: null, strokeLinecap: null, strokeLinejoin: null, absoluteStrokeWidth: true});
  assert.equal(nullStrokeAbs.props.source, iconSource(check));
  const nullProtoColor = native.Check({color: Object.create(null), fill: '#ff0000'});
  assert.match(decodeNativeSvg(nullProtoColor.props.source.uri), /color="#000000" fill="#ff0000"/);

  // Lone UTF-16 surrogates and null color/fill do not crash native rendering
  const surrogateFilled = native.Check({color: '#000000', fill: '\uD800'});
  assert.match(decodeNativeSvg(surrogateFilled.props.source.uri), /fill="\uFFFD"/);
  const nullPaint = native.Check({color: null, fill: '#ff0000'});
  assert.match(decodeNativeSvg(nullPaint.props.source.uri), /color="#000000" fill="#ff0000"/);
  const bothNullPaint = native.Check({color: null, fill: null});
  assert.equal(bothNullPaint.props.tintColor, '#000000');

  // Tinted vector reuse across color & size changes
  const dark = native.ProFib({color: '#ffffff'});
  const light = native.ProFib({color: '#000000', size: 48});
  assert.equal(dark.props.source, light.props.source, 'tint and size changes reuse vector geometry');
  assert.match(decodeNativeSvg(dark.props.source.uri), /stroke-width="1.5"/);

  // Tinted fill === 'currentColor' and fill === color render black SVG fill + native tintColor
  const currentFill = native.Check({color: '#00ff3f', fill: 'currentColor'});
  assert.equal(currentFill.props.tintColor, '#00ff3f');
  assert.match(decodeNativeSvg(currentFill.props.source.uri), /color="#000000" fill="#000000" stroke="#000000"/);

  const matchingFill = native.Check({color: '#35b5ff', fill: '#35b5ff'});
  assert.equal(matchingFill.props.tintColor, '#35b5ff');
  assert.match(decodeNativeSvg(matchingFill.props.source.uri), /color="#000000" fill="#000000" stroke="#000000"/);
  assert.equal(currentFill.props.source, matchingFill.props.source, 'matching tint fills share cached black vector');

  // Explicit two-color fill disables tintColor and writes SVG colors directly
  const filled = native.ProCursorDot({color: '#008844', fill: '#ff0000'});
  assert.equal(filled.props.tintColor, undefined);
  assert.match(decodeNativeSvg(filled.props.source.uri), /color="#008844" fill="#ff0000"/);

  // React 19 ref forwarding & displayName
  const ref = {current: null};
  assert.equal(native.Check({ref}).props.ref, ref);
  assert.equal(native.Check.displayName, 'checkIcon');

  // Direct createNativeIcon invocation & aliases
  const customNative = createNativeIcon({name: 'custom-native', body: '<path d="M0 0"/>'});
  assert.equal(customNative.displayName, 'custom-nativeIcon');
  assert.equal(customNative({}).type.name, 'Image');
  for (const [alias, canonical] of Object.entries(catalog.aliases)) assert.equal(native[alias], native[canonical]);
  assert.equal(native.ProStar, native.ProIcon);
});

test('every icon renders identically on web and the native SVG source', async () => {
  const definitionsByName = await loadDefinitions();
  const variants = [[16, '#000000', 1.5], [24, '#00a860', 2], [48, '#ffffff', 3]];
  const tasks = [];
  for (const icon of manifest.icons) {
    if (icon.aliasOf) continue;
    const definition = definitionsByName.get(icon.name);
    for (const [size, color, strokeWidth] of variants) {
      tasks.push({name: icon.name, symbol: icon.symbol, definition, size, color, strokeWidth});
    }
  }
  const render = (svg, px) => sharp(Buffer.from(svg)).resize(px, px).ensureAlpha().raw().toBuffer();
  await runInBatches(tasks, SHARP_BATCH_SIZE, async ({name, symbol, definition, size, color, strokeWidth}) => {
    const web = renderToStaticMarkup(createElement(icons[symbol], {size, color, strokeWidth}));
    const nativeSvg = toSvg(definition, {color, strokeWidth});
    const [webBuffer, nativeBuffer] = await Promise.all([render(web, size * 2), render(nativeSvg, size * 2)]);
    assert.deepEqual(webBuffer, nativeBuffer, `${name} at ${size}px`);
  });
});

test('optimized artwork stays visually equivalent to its catalog source', async () => {
  let worst = 0;
  const canonicalIcons = catalog.icons.filter(icon => !icon.aliasOf);
  const render = svg => sharp(Buffer.from(svg)).resize(96, 96).ensureAlpha().raw().toBuffer();
  await runInBatches(canonicalIcons, SHARP_BATCH_SIZE, async icon => {
    const body = icon.nodes.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([key, value]) => `${key}="${value}"`).join(' ')}/>`).join('');
    const original = toSvg({name: icon.name, body, strokeWidth: icon.strokeWidth}, {color: '#000000'});
    const optimized = readFileSync(join(packageRoot, 'svg', `${icon.name}.svg`), 'utf8').replace('currentColor', '#000000');
    const [a, b] = await Promise.all([render(original), render(optimized)]);
    let total = 0;
    for (let i = 3; i < a.length; i += 4) total += Math.abs(a[i] - b[i]);
    const meanAlphaDifference = total / (96 * 96 * 255);
    worst = Math.max(worst, meanAlphaDifference);
    assert(meanAlphaDifference < 0.003, `${icon.name}: alpha difference ${meanAlphaDifference}`);
  });
  console.log(`Largest mean alpha difference after optimization: ${(worst * 100).toFixed(4)}%`);
});

test('per-icon and barrel imports tree-shake; platform dependencies remain isolated', async () => {
  const cases = [
    ['react/index.js', ['Check'], 1500], ['react/check.js', ['Check'], 1500],
    ['react/index.js', ['Check', 'Search', 'ChevronRight'], 1900],
    ['native/index.js', ['Check'], 2100], ['native/check.js', ['Check'], 2100],
    ['react/index.js', ['ProFib'], 1600], ['react/pro-fib.js', ['ProFib'], 1600],
    ['native/index.js', ['ProFib'], 2300], ['native/pro-fib.js', ['ProFib'], 2300],
  ];
  const results = await Promise.all(cases.map(async ([entry, imports, maxGzip]) => {
    const result = await build({stdin: {contents: `export {${imports.join(',')}} from './dist/${entry}';`, resolveDir: packageRoot},
      bundle: true, write: false, minify: true, format: 'esm', platform: 'neutral', metafile: true, external: ['react', 'expo-image']});
    const code = result.outputFiles[0].contents;
    const gzip = gzipSync(code).byteLength;
    const graph = Object.values(result.metafile.outputs).flatMap(output => Object.entries(output.inputs).filter(([, stats]) => stats.bytesInOutput > 0).map(([path]) => path));
    assert(!graph.some(path => /lucide|react-native-svg|react-dom/.test(path)));
    assert(!graph.some(path => /definitions\/wallet|react\/wallet|native\/wallet/.test(path)) && !Buffer.from(code).includes(Buffer.from('wallet')), 'unused icon survives tree shaking');
    if (entry.startsWith('react')) assert(!Buffer.from(code).includes(Buffer.from('expo-image')));
    assert(gzip <= maxGzip, `${entry}: ${gzip} gzip bytes exceeds ${maxGzip}`);
    return {entry, icons: imports, bytes: code.byteLength, gzip};
  }));
  console.log(JSON.stringify(results));
});

test('consumer catalog is complete and chart defaults, fills, and dashed lines survive export', async () => {
  const definitionsByName = await loadDefinitions();
  const usage = JSON.parse(readFileSync(new URL('../usage.json', import.meta.url)));
  assert.equal(new Set(usage.icons.map(icon => icon.name)).size, usage.icons.length);
  for (const used of usage.icons) {
    const entry = manifest.icons.find(icon => icon.name === used.name);
    assert(entry, `Missing used icon ${used.name}`);
    assert(used.sources.length > 0, `No consumer evidence for ${used.name}`);
    if (used.collections.includes('pro-chart')) {
      assert.equal(entry.strokeWidth, 1.5);
      const definition = definitionsByName.get(entry.name);
      assert.match(toSvg(definition), /stroke-width="1.5"/);
      assert.match(renderToStaticMarkup(createElement(icons[entry.symbol])), /stroke-width="1.5"/);
    }
  }
  const ProCursorDot = definitionsByName.get('pro-cursor-dot');
  const filled = toSvg(ProCursorDot, {color: '#00ff3f'});
  assert.match(filled, /color="#00ff3f"/);
  assert.match(filled, /fill="currentColor"/);
  assert(catalog.icons.some(icon => icon.name.startsWith('pro-') && icon.nodes.some(([,attrs]) => attrs['stroke-dasharray'])), 'Chart dashed strokes are missing');
});

function decodeNativeSvg(uri) {
  assert.match(uri, /^data:image\/svg\+xml;base64,/);
  return Buffer.from(uri.split(',')[1], 'base64').toString('utf8');
}
