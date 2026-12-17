import { copyFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const outputDir = fileURLToPath(new URL('../public/generated/', import.meta.url));
const svgSourceDir = path.join(root, 'packages/icons/svg');
const svgOutputDir = path.join(outputDir, 'svg');

const provenance = JSON.parse(await readFile(path.join(root, 'vendor/bloxwap-hig/provenance.json'), 'utf8'));
await Promise.all(
  Object.entries(provenance.sha256).map(async ([file, expected]) => {
    const bytes = await readFile(path.join(root, 'vendor/bloxwap-hig', file));
    if (createHash('sha256').update(bytes).digest('hex') !== expected) {
      throw new Error(`HIG checksum mismatch: ${file}`);
    }
  }),
);

async function syncFile(src, dest) {
  const [srcStat, destStat] = await Promise.all([
    stat(src),
    stat(dest).catch(() => null),
  ]);
  if (destStat && destStat.size === srcStat.size && destStat.mtimeMs >= srcStat.mtimeMs) {
    return;
  }
  await copyFile(src, dest);
}

await mkdir(svgOutputDir, { recursive: true });
const [sourceSvgs, existingSvgs, existingTop] = await Promise.all([
  readdir(svgSourceDir),
  readdir(svgOutputDir),
  readdir(outputDir),
]);

const expectedSvgs = new Set(sourceSvgs);
const expectedTop = new Set(['svg', 'LICENSE', 'NOTICE']);

await Promise.all([
  ...existingSvgs
    .filter(name => !expectedSvgs.has(name))
    .map(name => rm(path.join(svgOutputDir, name), { recursive: true, force: true })),
  ...existingTop
    .filter(name => !expectedTop.has(name))
    .map(name => rm(path.join(outputDir, name), { recursive: true, force: true })),
  ...['LICENSE', 'NOTICE'].map(file => syncFile(path.join(root, 'packages/icons', file), path.join(outputDir, file))),
  ...sourceSvgs.map(name => syncFile(path.join(svgSourceDir, name), path.join(svgOutputDir, name))),
]);

console.log('Prepared SVG downloads and licenses from the reviewed UI catalog.');
