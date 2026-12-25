export type Collection = 'bloxwap' | 'pro-chart';
export type SourceRepository = 'bloxwap/monorepo' | 'bloxwap/chart';

export type CatalogIcon = {
  name: string;
  symbol: string;
  body: string;
  category: string;
  aliases: string[];
  strokeWidth: number;
  collections: Collection[];
  sourceRepo: SourceRepository;
  sourcePath: string;
};

/** Compact RSC-serializable icon shape with derivable defaults omitted. */
export type CompactCatalogIcon = {
  n: string;
  b: string;
  p?: string;
  s?: string;
  w?: number;
  c?: Collection[];
  r?: SourceRepository;
  a?: string[];
};

const PRO_CHART_PATH_PREFIX = 'packages/chart/assets/icons/';

function toSymbol(name: string): string {
  return name.replace(/(?:^|-)([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
}

export function iconCategory(name: string): string {
  if (name.startsWith('pro-')) return 'Chart tools';
  if (/arrow|chevron|external-link|log-out|menu|house/.test(name)) return 'Navigation';
  if (/banknote|bitcoin|chart|coins|landmark|receipt|trending|wallet|scale/.test(name)) return 'Finance';
  if (/lock|shield|key|ban/.test(name)) return 'Security';
  if (/bell|mail|message|megaphone|users|share|volume|audio|vibrate/.test(name)) return 'Communication';
  return 'Interface';
}

export function compactCatalogIcon(icon: CatalogIcon): CompactCatalogIcon {
  const isPro = icon.name.startsWith('pro-');
  const defaultCollection: Collection = isPro ? 'pro-chart' : 'bloxwap';
  const defaultRepo: SourceRepository = icon.collections[0] === 'pro-chart' ? 'bloxwap/chart' : 'bloxwap/monorepo';
  const defaultStrokeWidth = isPro ? 1.5 : 2;
  const defaultPath = isPro ? `${PRO_CHART_PATH_PREFIX}${icon.name.slice(4)}.svg` : undefined;
  const aliases = icon.aliases.filter(
    alias => alias !== icon.symbol && alias.toLowerCase() !== icon.name,
  );

  const compact: CompactCatalogIcon = { n: icon.name, b: icon.body };
  if (icon.sourcePath !== defaultPath) compact.p = icon.sourcePath;
  if (icon.symbol !== toSymbol(icon.name)) compact.s = icon.symbol;
  if (icon.strokeWidth !== defaultStrokeWidth) compact.w = icon.strokeWidth;
  if (icon.collections.length !== 1 || icon.collections[0] !== defaultCollection) compact.c = icon.collections;
  if (icon.sourceRepo !== defaultRepo) compact.r = icon.sourceRepo;
  if (aliases.length > 0) compact.a = aliases;
  return compact;
}

export function hydrateCatalogIcon(entry: CompactCatalogIcon): CatalogIcon {
  const isPro = entry.n.startsWith('pro-');
  const collections: Collection[] = entry.c ?? [isPro ? 'pro-chart' : 'bloxwap'];
  const sourceRepo: SourceRepository = entry.r ?? (collections[0] === 'pro-chart' ? 'bloxwap/chart' : 'bloxwap/monorepo');
  const sourcePath = entry.p ?? (isPro ? `${PRO_CHART_PATH_PREFIX}${entry.n.slice(4)}.svg` : '');
  return {
    name: entry.n,
    symbol: entry.s ?? toSymbol(entry.n),
    body: entry.b,
    category: iconCategory(entry.n),
    strokeWidth: entry.w ?? (isPro ? 1.5 : 2),
    collections,
    sourceRepo,
    sourcePath,
    aliases: entry.a ?? [],
  };
}
