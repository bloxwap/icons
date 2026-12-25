import {
  readdirSync,
  readFileSync,
  writeFileSync,
  statSync,
  existsSync,
  rmSync,
  mkdirSync,
  mkdtempSync,
  copyFileSync,
  renameSync,
} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {build} from 'esbuild';

const execFileAsync = promisify(execFile);
const packageRoot = fileURLToPath(new URL('..', import.meta.url));
process.chdir(packageRoot);

const skipGenerateFlag = process.argv.includes('--skip-generate');
const generateInputs = ['catalog.json', 'scripts/geometry.mjs', 'scripts/generate.mjs'];
const generateSentinels = ['manifest.json', 'src/react/index.ts', 'src/native/index.ts'];
const generateStampPath = 'node_modules/.cache/bloxwap-icons-generate.sha256';

function hashFiles(paths) {
  const hash = createHash('sha256');
  for (const path of paths) {
    hash.update(path).update('\0').update(readFileSync(path)).update('\0');
  }
  return hash.digest('hex');
}

function generatedOutputsComplete(catalog) {
  for (const sentinel of generateSentinels) {
    if (!existsSync(sentinel)) return false;
  }
  for (const dir of ['src/definitions', 'src/react', 'src/native', 'svg']) {
    if (!existsSync(dir)) return false;
  }
  const defs = new Set(readdirSync('src/definitions'));
  const reacts = new Set(readdirSync('src/react'));
  const natives = new Set(readdirSync('src/native'));
  const svgs = new Set(readdirSync('svg'));
  if (defs.size !== catalog.icons.length || svgs.size !== catalog.icons.length) return false;
  if (!reacts.has('index.ts') || !natives.has('index.ts')) return false;
  for (const icon of catalog.icons) {
    if (!defs.has(`${icon.name}.ts`) || !reacts.has(`${icon.name}.ts`) || !natives.has(`${icon.name}.ts`) || !svgs.has(`${icon.name}.svg`)) {
      return false;
    }
  }
  return true;
}

function canSkipGenerate(catalog, inputHash) {
  if (!generatedOutputsComplete(catalog)) return false;
  const manifestHash = hashFiles(['manifest.json']);
  const expectedStamp = `${inputHash}:${manifestHash}`;
  if (existsSync(generateStampPath) && readFileSync(generateStampPath, 'utf8').trim() === expectedStamp) {
    return true;
  }
  const latestInput = Math.max(...generateInputs.map(path => statSync(path).mtimeMs));
  const earliestOutput = Math.min(...generateSentinels.map(path => statSync(path).mtimeMs));
  if (latestInput <= earliestOutput) {
    mkdirSync(dirname(generateStampPath), {recursive: true});
    writeFileSync(generateStampPath, expectedStamp + '\n');
    return true;
  }
  return false;
}

if (!skipGenerateFlag) {
  const catalog = JSON.parse(readFileSync('catalog.json', 'utf8'));
  const inputHash = hashFiles(generateInputs);
  if (!canSkipGenerate(catalog, inputHash)) {
    const {generate} = await import('./generate.mjs');
    const {count} = generate(packageRoot);
    console.log(`Generated ${count} icons for web, native, and SVG.`);
    const manifestHash = hashFiles(['manifest.json']);
    mkdirSync(dirname(generateStampPath), {recursive: true});
    writeFileSync(generateStampPath, `${inputHash}:${manifestHash}\n`);
  }
}

function files(directory) {
  return readdirSync(directory, {withFileTypes: true}).flatMap(entry => entry.isDirectory()
    ? files(`${directory}/${entry.name}`) : [`${directory}/${entry.name}`]);
}

function buildGeneratedDeclarations(manifest) {
  const declarations = new Map();
  const iconByName = new Map(manifest.icons.map(icon => [icon.name, icon]));
  const aliasesBySymbol = new Map();
  for (const [alias, canonical] of Object.entries(manifest.aliases)) {
    const list = aliasesBySymbol.get(canonical);
    if (list) list.push(`${canonical} as ${alias}`);
    else aliasesBySymbol.set(canonical, [`${canonical} as ${alias}`]);
  }
  for (const icon of manifest.icons) {
    const defSource = readFileSync(`src/definitions/${icon.name}.ts`, 'utf8');
    const match = defSource.match(/export const ([A-Za-z0-9]+) = (\{.*\}) as const satisfies IconDefinition;/);
    if (!match) throw new Error(`Unexpected definition format in src/definitions/${icon.name}.ts`);
    const [, symbol, jsonLiteral] = match;
    const def = JSON.parse(jsonLiteral);
    const fields = [
      `readonly name:${JSON.stringify(def.name)}`,
      `readonly body:${JSON.stringify(def.body)}`,
      ...(def.strokeWidth !== undefined ? [`readonly strokeWidth:${def.strokeWidth}`] : []),
    ];
    declarations.set(`dist/definitions/${icon.name}.d.ts`, Buffer.from(`export declare const ${symbol}:{${fields.join(';')}};\n`));
    if (icon.aliasOf) {
      const canonical = iconByName.get(icon.aliasOf);
      const aliasDts = Buffer.from(`export{${canonical.symbol} as ${icon.symbol}}from'./${canonical.name}.js';\n`);
      declarations.set(`dist/react/${icon.name}.d.ts`, aliasDts);
      declarations.set(`dist/native/${icon.name}.d.ts`, aliasDts);
    } else {
      const componentDts = Buffer.from(`import type{IconComponent}from'./create-icon.js';export declare const ${icon.symbol}:IconComponent;\n`);
      declarations.set(`dist/react/${icon.name}.d.ts`, componentDts);
      declarations.set(`dist/native/${icon.name}.d.ts`, componentDts);
    }
  }
  let indexDts = "export type{IconProps,IconComponent}from'./create-icon.js';\n";
  for (const icon of manifest.icons) {
    const aliases = aliasesBySymbol.get(icon.symbol) ?? [];
    indexDts += `export{${[icon.symbol, ...aliases].join(',')}}from'./${icon.name}.js';\n`;
  }
  const indexBuffer = Buffer.from(indexDts);
  declarations.set('dist/react/index.d.ts', indexBuffer);
  declarations.set('dist/native/index.d.ts', indexBuffer);
  return declarations;
}

const manifestBytes = readFileSync('manifest.json');
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const generatedTs = new Set(['src/react/index.ts', 'src/native/index.ts']);
for (const icon of manifest.icons) {
  generatedTs.add(`src/definitions/${icon.name}.ts`);
  generatedTs.add(`src/react/${icon.name}.ts`);
  generatedTs.add(`src/native/${icon.name}.ts`);
}
const allSrc = files('src').filter(path => /\.tsx?$/.test(path));
const handWritten = allSrc.filter(path => !generatedTs.has(path));

const temporary = mkdtempSync(`${tmpdir()}/bloxwap-icons-build-`);
try {
  const tscPromise = execFileAsync(
    process.execPath,
    [
      'node_modules/typescript/bin/tsc',
      '--ignoreConfig',
      '--emitDeclarationOnly',
      '--declaration',
      '--target', 'ES2022',
      '--module', 'NodeNext',
      '--moduleResolution', 'NodeNext',
      '--jsx', 'react-jsx',
      '--strict',
      '--skipLibCheck',
      '--verbatimModuleSyntax',
      '--rootDir', 'src',
      '--outDir', temporary,
      ...handWritten,
    ],
    {cwd: packageRoot},
  ).catch(err => {
    if (err.stdout) process.stdout.write(err.stdout);
    if (err.stderr) process.stderr.write(err.stderr);
    throw err;
  });

  const esbuildPromise = build({
    entryPoints: allSrc,
    absWorkingDir: packageRoot,
    outbase: 'src',
    outdir: temporary,
    format: 'esm',
    target: 'es2022',
    platform: 'neutral',
    bundle: false,
    jsx: 'automatic',
    legalComments: 'none',
    minifySyntax: true,
  });

  const inMemoryOutputs = buildGeneratedDeclarations(manifest);
  inMemoryOutputs.set('dist/manifest.json', Buffer.from(JSON.stringify(manifest)));
  inMemoryOutputs.set('dist/usage.json', Buffer.from(JSON.stringify(JSON.parse(readFileSync('usage.json', 'utf8')))));

  await Promise.all([tscPromise, esbuildPromise]);

  // Keep live consumers resolvable while building. Unchanged files retain their
  // timestamps, so another docs build does not trigger needless hot reloads.
  const outputs = new Set();
  const createdDirs = new Set();
  function ensureDir(dir) {
    if (!createdDirs.has(dir)) {
      mkdirSync(dir, {recursive: true});
      createdDirs.add(dir);
    }
  }
  function syncBuffer(target, bytes) {
    outputs.add(target);
    const existing = statSync(target, {throwIfNoEntry: false});
    if (existing && existing.size === bytes.length && readFileSync(target).equals(bytes)) return;
    ensureDir(dirname(target));
    const staged = `${target}.next-${process.pid}`;
    try {
      writeFileSync(staged, bytes);
      renameSync(staged, target);
    } finally { rmSync(staged, {force: true}); }
  }
  function syncFile(source, target) {
    outputs.add(target);
    const existing = statSync(target, {throwIfNoEntry: false});
    if (existing && existing.size === statSync(source).size && readFileSync(target).equals(readFileSync(source))) return;
    ensureDir(dirname(target));
    const staged = `${target}.next-${process.pid}`;
    try {
      copyFileSync(source, staged);
      renameSync(staged, target);
    } finally { rmSync(staged, {force: true}); }
  }

  for (const [target, bytes] of inMemoryOutputs) syncBuffer(target, bytes);
  for (const source of files(temporary)) {
    syncFile(source, `dist/${source.slice(temporary.length + 1)}`);
  }
  for (const target of files('dist')) {
    if (!outputs.has(target) && !/\.next-\d+$/.test(target)) rmSync(target);
  }
} finally { rmSync(temporary, {recursive: true, force: true}); }
