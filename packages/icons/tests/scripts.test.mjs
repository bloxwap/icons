import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {optimizeIcon} from '../scripts/geometry.mjs';
import {generate, runCli} from '../scripts/generate.mjs';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));

test('optimizeIcon optimizes valid shapes, preserves circles, escapes attributes, and rejects unsafe geometry', () => {
  const result = optimizeIcon({
    name: 'sample',
    nodes: [
      ['circle', {cx: 12, cy: 12, r: 8, fill: 'none'}],
      ['rect', {x: 4, y: 4, width: 16, height: 16}],
      ['ellipse', {cx: 12, cy: 12, rx: 6, ry: 4}],
      ['path', {d: 'M4 12 L20 12', 'stroke-dasharray': '2 2'}],
    ],
    strokeWidth: 1.5,
  });
  assert.equal(result.nodes[0][0], 'circle');
  assert.equal(result.nodes[1][0], 'rect');
  assert.equal(result.nodes[2][0], 'ellipse');
  assert.match(result.svg, /stroke-width="1.5"/);
  assert.match(result.body, /stroke-dasharray="2 2"/);

  // Lines, polylines, and polygons convert to path (and merge) while circles stay intact;
  // omitted line coordinates default to 0 and degenerate/empty points stay unconverted.
  const merged = optimizeIcon({
    name: 'lines-and-polys',
    nodes: [
      ['circle', {cx: 12, cy: 12, r: 10}],
      ['line', {x1: 12, y1: 8, x2: 12, y2: 12}],
      ['line', {x1: 12, y1: 16, x2: 12.01, y2: 16}],
      ['polyline', {points: '2 12 6 12 8 15'}],
      ['polygon', {points: '2 2 6 2 4 6'}],
    ],
  });
  assert.equal(merged.nodes[0][0], 'circle');
  assert.equal(merged.nodes.length, 2);
  assert.equal(merged.nodes[1][0], 'path');
  assert.match(merged.nodes[1][1].d, /[zZ]/);

  const defaultLineAndBadPoly = optimizeIcon({
    name: 'edge-lines',
    nodes: [
      ['line', {x2: 4}],
      ['line', {x1: 4}],
      ['polyline', {points: '1 2'}],
      ['polyline', {points: 'none'}],
      ['polygon', {points: '1 2 3'}],
      ['polygon', {}],
    ],
  });
  assert.deepEqual(defaultLineAndBadPoly.nodes.map(([tag]) => tag), ['path', 'polyline', 'polyline', 'polygon']);

  // Default strokeWidth (2) and attribute escaping
  const escaped = optimizeIcon({
    name: 'escaped',
    nodes: [['path', {d: 'M0 0h10', fill: 'a&b"c<d'}]],
  });
  assert.match(escaped.svg, /stroke-width="2"/);

  // Reject unsupported tag
  assert.throws(
    () => optimizeIcon({name: 'bad-tag', nodes: [['script', {d: 'M0 0'}]]}),
    /Unsupported geometry in bad-tag/,
  );

  // Reject unsupported attribute
  assert.throws(
    () => optimizeIcon({name: 'bad-attr', nodes: [['path', {d: 'M0 0', onclick: 'alert(1)'}]]}),
    /Unsupported geometry in bad-attr/,
  );

  // Reject malformed icon/nodes/attrs, control chars, non-finite numbers, empty nodes, and invalid or injected strokeWidth
  for (const badIcon of [
    null,
    {name: 'no-nodes', nodes: null},
    {name: 'empty-nodes', nodes: []},
    {name: 'bad-entry', nodes: [['path']]},
    {name: 'null-attrs', nodes: [['path', null]]},
    {name: 'array-attrs', nodes: [['path', []]]},
    {name: 'null-proto-val', nodes: [['path', {d: Object.create(null)}]]},
    {name: 'ctrl-char', nodes: [['path', {d: 'M0 0L10 10\x00'}]]},
    {name: 'nan-coord', nodes: [['circle', {cx: Number.NaN, cy: 12, r: 6}]]},
  ]) {
    assert.throws(() => optimizeIcon(badIcon), /Unsupported geometry/);
  }
  // Reject degenerate geometry that optimizes away to an empty SVG
  for (const emptyOut of [
    {name: 'zero-rect', nodes: [['rect', {x: 0, y: 0, width: 0, height: 0}]]},
    {name: 'empty-path', nodes: [['path', {d: ''}]]},
    {name: 'bad-line', nodes: [['line', {x1: 'abc', y1: '0', x2: '10', y2: '10'}]]},
  ]) {
    assert.throws(() => optimizeIcon(emptyOut), /Empty optimized geometry/);
  }
  for (const badStroke of ['2"><script>', -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => optimizeIcon({name: 'bad-sw', strokeWidth: badStroke, nodes: [['path', {d: 'M0 0h10'}]]}),
      /Invalid strokeWidth in bad-sw/,
    );
  }
  assert.match(optimizeIcon({name: 'zero-sw', strokeWidth: 0, nodes: [['path', {d: 'M0 0h10'}]]}).svg, /stroke-width="0"/);

  // Reject missing svg root, unexpected optimized element, or disallowed attribute emitted by optimizer
  assert.throws(
    () => optimizeIcon(
      {name: 'no-svg', nodes: [['path', {d: 'M0 0'}]]},
      (_doc, config) => {
        const plugin = config.plugins.find(p => p.name === 'capture-geometry');
        plugin.fn().root.exit({children: []});
        return {data: ''};
      },
    ),
    /Missing svg root in no-svg/,
  );
  assert.throws(
    () => optimizeIcon(
      {name: 'bad-out-attr', nodes: [['path', {d: 'M0 0'}]]},
      (_doc, config) => {
        const plugin = config.plugins.find(p => p.name === 'capture-geometry');
        plugin.fn().root.exit({
          children: [{
            name: 'svg',
            children: [{type: 'element', name: 'path', attributes: {d: 'M0 0', onclick: 'x'}}],
          }],
        });
        return {data: '<svg><path d="M0 0"/></svg>'};
      },
    ),
    /Unexpected optimized attribute in bad-out-attr/,
  );
  assert.throws(
    () => optimizeIcon(
      {name: 'bad-out', nodes: [['path', {d: 'M0 0'}]]},
      (_doc, config) => {
        const plugin = config.plugins.find(p => p.name === 'capture-geometry');
        plugin.fn().root.exit({
          children: [{
            name: 'svg',
            children: [
              {type: 'comment', value: 'ignored'},
              {type: 'element', name: 'g', attributes: {}},
            ],
          }],
        });
        return {data: '<svg><g/></svg>'};
      },
    ),
    /Unexpected optimized node g/,
  );
});

test('generate produces definitions, react, native, svg, aliases, checks staleness, and removes obsolete outputs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloxwap-icons-gen-'));
  try {
    const sampleCatalog = {
      grid: 24,
      strokeWidth: 2,
      aliases: {AliasOne: 'SampleIcon', AliasTwo: 'SampleIcon'},
      icons: [
        {
          name: 'sample-icon',
          symbol: 'SampleIcon',
          source: 'test@1.0.0',
          nodes: [['path', {d: 'M4 12 L20 12', 'stroke-dasharray': '2 2'}]],
        },
        {
          name: 'chart-line',
          symbol: 'ChartLine',
          source: 'test@1.0.0',
          strokeWidth: 1.5,
          nodes: [['circle', {cx: 12, cy: 12, r: 6}], ['path', {d: 'M2 20 L22 4'}]],
        },
        {
          name: 'chart-alias',
          symbol: 'ChartAlias',
          source: 'test@1.0.0',
          strokeWidth: 1.5,
          aliasOf: 'chart-line',
          nodes: [['circle', {cx: 12, cy: 12, r: 6}], ['path', {d: 'M2 20 L22 4'}]],
        },
        {
          name: 'plain-alias',
          symbol: 'PlainAlias',
          source: 'test@1.0.0',
          aliasOf: 'sample-icon',
          nodes: [['path', {d: 'M4 12 L20 12', 'stroke-dasharray': '2 2'}]],
        },
      ],
    };
    writeFileSync(join(dir, 'catalog.json'), JSON.stringify(sampleCatalog, null, 2));

    // Check mode before any output exists flags stale and hits missing-directory branch
    assert.equal(runCli(['--check'], dir), 1);

    // Generate writes all outputs cleanly
    assert.equal(runCli([], dir), 0);
    assert(existsSync(join(dir, 'manifest.json')));
    assert(existsSync(join(dir, 'svg/sample-icon.svg')));
    assert.match(readFileSync(join(dir, 'src/react/index.ts'), 'utf8'), /SampleIcon, SampleIcon as AliasOne, SampleIcon as AliasTwo/);
    assert.match(readFileSync(join(dir, 'src/native/chart-alias.ts'), 'utf8'), /export \{ChartLine as ChartAlias\} from '\.\/chart-line\.js';/);
    assert.match(readFileSync(join(dir, 'src/react/sample-icon.ts'), 'utf8'), /strokeDasharray/);
    assert.doesNotMatch(readFileSync(join(dir, 'src/react/sample-icon.ts'), 'utf8'), /"key":0/);
    assert.match(readFileSync(join(dir, 'src/react/chart-line.ts'), 'utf8'), /"key":0[\s\S]*"key":1/);

    // Check mode on up-to-date outputs succeeds
    assert.equal(runCli(['--check'], dir), 0);

    // Hand-written non-generated files and subdirectories are preserved; obsolete generated TS + SVG files are flagged & cleaned
    const handWritten = join(dir, 'src/react/create-icon.tsx');
    const nestedDir = join(dir, 'svg/nested');
    const obsoleteTs = join(dir, 'src/react/old-icon.ts');
    const obsoleteSvg = join(dir, 'svg/old-icon.svg');
    mkdirSync(nestedDir, {recursive: true});
    writeFileSync(handWritten, 'export const custom = true;\n');
    writeFileSync(obsoleteTs, '// Generated by scripts/generate.mjs. Edit catalog.json.\nexport const Old = 1;\n');
    writeFileSync(obsoleteSvg, '<svg/>\n');

    assert.deepEqual(generate(dir, {check: true}), {stale: true, count: 4});
    assert(existsSync(obsoleteTs));
    assert(existsSync(obsoleteSvg));

    // Re-generating removes obsolete generated files while preserving hand-written files and subdirectories
    assert.deepEqual(generate(dir), {stale: false, count: 4});
    assert(!existsSync(obsoleteTs));
    assert(!existsSync(obsoleteSvg));
    assert(existsSync(handWritten));
    assert(existsSync(nestedDir));

    // Stale generated file detection
    writeFileSync(join(dir, 'svg/sample-icon.svg'), '<svg>stale</svg>\n');
    assert.deepEqual(generate(dir, {check: true}), {stale: true, count: 4});

    // Malformed top-level catalog shapes are rejected cleanly
    for (const badShape of [null, {}, {icons: [], aliases: null}, {icons: [], aliases: []}]) {
      writeFileSync(join(dir, 'catalog.json'), JSON.stringify(badShape));
      assert.throws(() => generate(dir), /Invalid catalog format/);
    }

    // Invalid icon name, reserved name, invalid/reserved symbol, duplicate name, duplicate symbol, invalid geometry alias, and invalid alias guards
    for (const badCatalog of [
      {...sampleCatalog, icons: [null]},
      {...sampleCatalog, icons: [{...sampleCatalog.icons[0], name: 123}]},
      {...sampleCatalog, icons: [{...sampleCatalog.icons[0], name: 'BadName'}]},
      {...sampleCatalog, icons: [{...sampleCatalog.icons[0], name: 'index'}]},
      {...sampleCatalog, icons: [{...sampleCatalog.icons[0], name: 'create-icon'}]},
      {...sampleCatalog, icons: [{...sampleCatalog.icons[0], name: 'source'}]},
      {...sampleCatalog, icons: [{...sampleCatalog.icons[0], symbol: null}]},
      {...sampleCatalog, icons: [{...sampleCatalog.icons[0], symbol: 'badSymbol'}]},
      {...sampleCatalog, icons: [{...sampleCatalog.icons[0], symbol: 'IconProps'}]},
      {...sampleCatalog, icons: [sampleCatalog.icons[0], sampleCatalog.icons[0]]},
      {...sampleCatalog, icons: [sampleCatalog.icons[0], {...sampleCatalog.icons[1], symbol: sampleCatalog.icons[0].symbol}]},
    ]) {
      writeFileSync(join(dir, 'catalog.json'), JSON.stringify(badCatalog));
      assert.throws(() => generate(dir), /Invalid or repeated icon/);
    }

    for (const badAlias of [
      {...sampleCatalog.icons[2], aliasOf: 'missing-icon'},
      {...sampleCatalog.icons[2], aliasOf: sampleCatalog.icons[2].name},
      {...sampleCatalog.icons[2], aliasOf: 'plain-alias', nodes: sampleCatalog.icons[0].nodes, strokeWidth: undefined},
      {...sampleCatalog.icons[2], nodes: [['path', {d: 'M0 0 L1 1'}]]},
      {...sampleCatalog.icons[2], strokeWidth: 2},
    ]) {
      writeFileSync(join(dir, 'catalog.json'), JSON.stringify({
        ...sampleCatalog,
        icons: [sampleCatalog.icons[0], sampleCatalog.icons[1], sampleCatalog.icons[3], badAlias],
      }));
      assert.throws(() => generate(dir), /Invalid geometry alias/);
    }

    for (const badAliases of [
      {'Evil; process.exit(1)//': 'SampleIcon'},
      {IconComponent: 'SampleIcon'},
      {GoodAlias: null},
      {GoodAlias: 'badTarget'},
      {GoodAlias: 'MissingSymbol'},
      {SampleIcon: 'SampleIcon'},
    ]) {
      writeFileSync(join(dir, 'catalog.json'), JSON.stringify({
        ...sampleCatalog,
        aliases: badAliases,
      }));
      assert.throws(() => generate(dir), /Invalid alias/);
    }

    // strokeWidth: 0 is preserved consistently in definitions, react component, and manifest
    writeFileSync(join(dir, 'catalog.json'), JSON.stringify({
      grid: 24,
      strokeWidth: 2,
      aliases: {},
      icons: [{
        name: 'zero-sw',
        symbol: 'ZeroSw',
        source: 'test@1.0.0',
        strokeWidth: 0,
        nodes: [['path', {d: 'M0 0h10'}]],
      }],
    }));
    assert.deepEqual(generate(dir), {stale: false, count: 1});
    assert.match(readFileSync(join(dir, 'src/definitions/zero-sw.ts'), 'utf8'), /"strokeWidth":0/);
    assert.match(readFileSync(join(dir, 'src/react/zero-sw.ts'), 'utf8'), /, 0\);/);
    assert.equal(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).icons[0].strokeWidth, 0);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('generate.mjs CLI verifies a 1-icon fixture catalog without changes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloxwap-icons-cli-'));
  try {
    writeFileSync(join(dir, 'catalog.json'), JSON.stringify({
      grid: 24,
      strokeWidth: 2,
      aliases: {},
      icons: [{
        name: 'check',
        symbol: 'Check',
        source: 'test@1.0.0',
        nodes: [['path', {d: 'M20 6 9 17l-5-5'}]],
      }],
    }));
    assert.equal(runCli([], dir), 0);
    const res = spawnSync(process.execPath, ['scripts/generate.mjs', '--check', dir], {cwd: packageRoot, encoding: 'utf8'});
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /Verified 1 icons for web, native, and SVG\./);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
