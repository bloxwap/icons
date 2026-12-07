import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import * as icons from '../dist/react/index.js';

export function previewPath(outDir) {
  return join(outDir ?? fileURLToPath(new URL('../../../artifacts', import.meta.url)), 'gallery.html');
}

export function renderPreviewHtml(manifest, iconComponents = icons) {
  const cells = manifest.icons.map(({name, symbol}) =>
    `<figure>${renderToStaticMarkup(createElement(iconComponents[symbol], {size: 28, 'aria-label': name}))}<figcaption>${name}</figcaption></figure>`).join('');
  const stroke = renderToStaticMarkup(createElement(iconComponents.Check, {size: 48, absoluteStrokeWidth: true, id: 'absolute', color: '#b000d0'}));
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Bloxwap icon verification</title><style>body{margin:40px;background:#111;color:#00c853;font:14px system-ui}h1{color:white}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:24px}figure{margin:0;display:grid;justify-items:center;gap:12px}figcaption{color:#aaa;font-size:11px}</style><h1>Bloxwap icons · ${manifest.icons.length} shared vectors</h1><p>48px absolute stroke check: ${stroke}</p><main>${cells}</main></html>`;
}

export function writePreview(outDir) {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  const file = previewPath(outDir);
  mkdirSync(dirname(file), {recursive: true});
  writeFileSync(file, renderPreviewHtml(manifest));
  return file;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  writePreview(process.argv[2]);
}
