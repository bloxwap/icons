import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from '../../../packages/icons/manifest.json';
import pkg from '../../../packages/icons/package.json';
import usage from '../../../packages/icons/usage.json';
import {
  iconCategory,
  type CatalogIcon,
  type Collection,
  type SourceRepository,
} from './catalog-shared';

export const packageVersion = pkg.version;

export {
  compactCatalogIcon,
  type CatalogIcon,
  type Collection,
  type CompactCatalogIcon,
  type SourceRepository,
} from './catalog-shared';

export function getRepositoryBaseUrls(): Record<SourceRepository, string> {
  return Object.fromEntries(
    Object.entries(usage.repositories).map(([repo, info]) => [repo, `https://github.com/${repo}/blob/${info.commit}`]),
  ) as Record<SourceRepository, string>;
}

let cachedIcons: CatalogIcon[] | null = null;

export function getIcons(): CatalogIcon[] {
  if (cachedIcons) return cachedIcons;
  const catalog = JSON.parse(readFileSync(resolve(process.cwd(), '../../packages/icons/catalog.json'), 'utf8'));
  const manifestByName = new Map(manifest.icons.map(icon => [icon.name, icon]));
  const aliasesBySymbol = new Map<string, string[]>();
  for (const [alias, symbol] of Object.entries(catalog.aliases as Record<string, string>)) {
    const list = aliasesBySymbol.get(symbol);
    if (list) list.push(alias);
    else aliasesBySymbol.set(symbol, [alias]);
  }

  cachedIcons = usage.icons.map(entry => {
    const icon = manifestByName.get(entry.name);
    if (!icon) throw new Error(`Used icon is missing from the generated manifest: ${entry.name}`);
    const svg = readFileSync(resolve(process.cwd(), `../../packages/icons/svg/${icon.name}.svg`), 'utf8');
    const source = entry.sources[0];
    if (!source) throw new Error(`Used icon is missing source metadata: ${entry.name}`);
    const extraAliases = aliasesBySymbol.get(icon.symbol) ?? [];
    return {
      name: icon.name,
      symbol: icon.symbol,
      body: svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, ''),
      category: iconCategory(icon.name),
      strokeWidth: icon.strokeWidth,
      collections: entry.collections as Collection[],
      sourceRepo: source.repository as SourceRepository,
      sourcePath: source.path,
      aliases: [...entry.searchTerms, ...extraAliases],
    };
  });
  return cachedIcons;
}
