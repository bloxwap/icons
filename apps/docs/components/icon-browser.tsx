'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { tokens } from '@bloxwap/hig-tokens';
import { toSvg } from '@bloxwap/icons';
import {
  hydrateCatalogIcon,
  type CatalogIcon,
  type Collection,
  type CompactCatalogIcon,
  type SourceRepository,
} from '@/lib/catalog-shared';
import { CopyButton } from './copy-button';
import { IconArt } from './icon-art';

const categories = ['All icons', 'Interface', 'Navigation', 'Finance', 'Security', 'Communication', 'Chart tools'];
const colors = [
  { label: 'White', value: tokens.colors.text.srgb },
  { label: 'Green', value: tokens.colors.action.srgb },
  { label: 'Blue', value: tokens.colors.info.srgb },
  { label: 'Gold', value: tokens.colors.warning.srgb },
];
const collections = [
  ['all', 'All collections'],
  ['bloxwap', 'Bloxwap'],
  ['pro-chart', 'Pro chart'],
] as const;
const formats = ['React', 'React Native', 'SVG'] as const;
const PAGE_SIZE = 60;
type Format = (typeof formats)[number];

const IconTile = memo(function IconTile({
  icon,
  selected,
  size,
  stroke,
  onSelect,
}: {
  icon: CatalogIcon;
  selected: boolean;
  size: number;
  stroke: number | null;
  onSelect: (name: string) => void;
}) {
  return (
    <button
      type="button"
      className="icon-tile"
      data-icon-name={icon.name}
      aria-label={`Select ${icon.name}`}
      aria-pressed={selected}
      onClick={() => onSelect(icon.name)}
    >
      <IconArt icon={icon} size={size} stroke={stroke ?? icon.strokeWidth} />
      <span>{icon.name}</span>
    </button>
  );
});

export function IconBrowser({
  icons,
  repoBaseUrls,
}: {
  icons: CompactCatalogIcon[];
  repoBaseUrls: Record<SourceRepository, string>;
}) {
  const inspector = useRef<HTMLElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const pendingFocusName = useRef<string | null>(null);
  const [query, setQuery] = useState('');
  const [collection, setCollection] = useState<Collection | 'all'>('all');
  const [category, setCategory] = useState('All icons');
  const [selectedName, setSelectedName] = useState('wallet');
  const [size, setSize] = useState(24);
  const [stroke, setStroke] = useState<number | null>(null);
  const [color, setColor] = useState<string>(colors[0].value);
  const [format, setFormat] = useState<Format>('React');
  const [limit, setLimit] = useState(PAGE_SIZE);

  const { hydratedIcons, iconsByName, searchableIcons, collectionCounts } = useMemo(() => {
    const byName = new Map<string, CatalogIcon>();
    const counts: Record<Collection | 'all', number> = { all: icons.length, bloxwap: 0, 'pro-chart': 0 };
    const hydrated: CatalogIcon[] = [];
    const searchable = icons.map(entry => {
      const icon = hydrateCatalogIcon(entry);
      hydrated.push(icon);
      byName.set(icon.name, icon);
      for (const item of icon.collections) counts[item]++;
      return {
        icon,
        haystack: [icon.name, icon.symbol, ...icon.aliases].join('\0').toLowerCase(),
      };
    });
    return { hydratedIcons: hydrated, iconsByName: byName, searchableIcons: searchable, collectionCounts: counts };
  }, [icons]);

  const selected = iconsByName.get(selectedName) ?? hydratedIcons[0];
  const rawStroke = stroke ?? selected?.strokeWidth ?? 2;
  const activeStroke = typeof rawStroke === 'number' && Number.isFinite(rawStroke) && rawStroke >= 0 ? rawStroke : 2;

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const matched: CatalogIcon[] = [];
    for (const { icon, haystack } of searchableIcons) {
      if (collection !== 'all' && !icon.collections.includes(collection)) continue;
      if (category !== 'All icons' && icon.category !== category) continue;
      if (normalizedQuery && !haystack.includes(normalizedQuery)) continue;
      matched.push(icon);
    }
    return matched;
  }, [searchableIcons, query, category, collection]);

  const { svg, downloadHref } = useMemo(() => {
    if (!selected) return { svg: '', downloadHref: '' };
    const markup = toSvg(selected, { color, strokeWidth: activeStroke }).replace(
      'width="24" height="24"',
      `width="${size}" height="${size}"`,
    );
    return {
      svg: markup,
      downloadHref: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`,
    };
  }, [selected, color, activeStroke, size]);

  const focusIconTile = useCallback((name: string, options?: FocusOptions) => {
    const buttons = results.current?.querySelectorAll<HTMLButtonElement>('button[data-icon-name]');
    if (!buttons) return;
    for (const button of buttons) {
      if (button.dataset.iconName === name) {
        button.focus(options);
        return;
      }
    }
  }, []);

  useEffect(() => {
    const name = pendingFocusName.current;
    if (!name) return;
    pendingFocusName.current = null;
    focusIconTile(name);
  }, [limit, focusIconTile]);

  const handleSelect = useCallback((name: string) => {
    setSelectedName(name);
    setStroke(null);
    if (window.matchMedia('(max-width: 800px)').matches) {
      inspector.current?.scrollIntoView({ block: 'start' });
      inspector.current?.focus({ preventScroll: true });
    }
  }, []);

  if (!selected) {
    return (
      <div className="icon-browser">
        <div className="empty-state">
          <h3>No icons available</h3>
        </div>
      </div>
    );
  }

  const code =
    format === 'SVG'
      ? svg
      : `import { ${selected.symbol} } from '@bloxwap/icons/${format === 'React' ? 'react' : 'native'}/${selected.name}';\n\n<${selected.symbol}\n  size={${size}}\n  color="${color}"\n  strokeWidth={${activeStroke}}\n/>`;

  const repoBaseUrl = repoBaseUrls[selected.sourceRepo];
  const sourceUrl = repoBaseUrl && selected.sourcePath ? `${repoBaseUrl}/${selected.sourcePath}` : '#';

  function reset() {
    setQuery('');
    setCollection('all');
    setCategory('All icons');
    setLimit(PAGE_SIZE);
    searchInput.current?.focus({ preventScroll: true });
  }

  return (
    <div className="icon-browser">
      <div className="collection-filters" role="group" aria-label="Icon collection">
        {collections.map(([value, label]) => (
          <button
            type="button"
            key={value}
            aria-pressed={collection === value}
            onClick={() => {
              setCollection(value);
              setCategory('All icons');
              setLimit(PAGE_SIZE);
              setStroke(null);
              if (value !== 'all') setSelectedName(value === 'pro-chart' ? 'pro-chart-candlestick' : 'wallet');
            }}
          >
            {label}
            <span>{collectionCounts[value]}</span>
          </button>
        ))}
      </div>
      <div className="browser-toolbar">
        <label className="icon-search">
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="m16 16 4 4" />
          </svg>
          <input
            ref={searchInput}
            type="search"
            aria-label="Search icons"
            placeholder={`Search ${icons.length} icons…`}
            value={query}
            onChange={event => {
              setQuery(event.target.value);
              setLimit(PAGE_SIZE);
            }}
          />
        </label>
        <span className="result-count" role="status">
          {filtered.length} {filtered.length === 1 ? 'icon' : 'icons'}
        </span>
      </div>
      <div className="category-filters" role="group" aria-label="Filter icons by category">
        {categories.map(item => (
          <button
            type="button"
            key={item}
            aria-pressed={category === item}
            onClick={() => {
              setCategory(item);
              setLimit(PAGE_SIZE);
            }}
          >
            {item}
          </button>
        ))}
      </div>
      <div className="browser-body">
        <div className="catalog-results" ref={results}>
          <div className="icon-grid" style={{ color }}>
            {filtered.slice(0, limit).map(icon => (
              <IconTile
                key={icon.name}
                icon={icon}
                selected={selectedName === icon.name}
                size={size}
                stroke={stroke}
                onSelect={handleSelect}
              />
            ))}
          </div>
          {filtered.length === 0 && (
            <div className="empty-state">
              <h3>No icons found</h3>
              <p>Try “arrow”, “wallet”, or another icon name.</p>
              <button type="button" className="hig-button" data-intent="secondary" onClick={reset}>
                Clear filters
              </button>
            </div>
          )}
          {filtered.length > limit && (
            <button
              type="button"
              className="hig-button show-more"
              data-intent="secondary"
              onClick={() => {
                pendingFocusName.current = filtered[limit]?.name ?? null;
                setLimit(current => current + PAGE_SIZE);
              }}
            >
              Show more icons ({filtered.length - limit})
            </button>
          )}
        </div>
        <aside className="icon-inspector" aria-label="Icon details" ref={inspector} tabIndex={-1}>
          <div className="inspector-heading">
            <h3 aria-live="polite">{selected.symbol}</h3>
            <span>24 × 24</span>
          </div>
          <a className="icon-source" href={sourceUrl}>
            {selected.collections.includes('pro-chart') ? 'Pro chart artwork' : 'Used in Bloxwap'} ↗
          </a>
          <div className="inspector-preview" style={{ color }}>
            <IconArt icon={selected} size={size * 3} stroke={activeStroke} />
          </div>
          <div className="preview-controls">
            <label>
              Size <output>{size} px</output>
              <input
                aria-label="Icon size"
                type="range"
                min="16"
                max="40"
                step="4"
                value={size}
                onChange={e => setSize(Number(e.target.value))}
              />
            </label>
            <label>
              Stroke <output>{activeStroke} px</output>
              <input
                aria-label="Stroke width"
                type="range"
                min="1"
                max="3"
                step="0.5"
                value={activeStroke}
                onChange={e => setStroke(Number(e.target.value))}
              />
            </label>
          </div>
          <div className="color-controls">
            <span>Color</span>
            <div role="group" aria-label="Icon color">
              {colors.map(item => (
                <button
                  type="button"
                  key={item.label}
                  aria-label={`${item.label} icons`}
                  aria-pressed={color === item.value}
                  style={{ backgroundColor: item.value }}
                  onClick={() => setColor(item.value)}
                />
              ))}
            </div>
          </div>
          <div className="format-tabs" role="group" aria-label="Code format">
            {formats.map(item => (
              <button type="button" key={item} aria-pressed={format === item} onClick={() => setFormat(item)}>
                {item}
              </button>
            ))}
          </div>
          <pre className="icon-code" tabIndex={0}>
            <code>{code}</code>
          </pre>
          <div className="inspector-actions">
            <CopyButton key={`${selected.name}-${format}-${size}-${stroke}-${color}`} text={code} />
            <a className="hig-button download-link" data-intent="ghost" href={downloadHref} download={`${selected.name}.svg`}>
              Download SVG ↗
            </a>
          </div>
          <button
            type="button"
            className="back-to-icons"
            onClick={() => {
              results.current?.scrollIntoView({ block: 'start' });
              focusIconTile(selected.name, { preventScroll: true });
            }}
          >
            ↑ Back to icons
          </button>
          <p className="inspector-note">Decorative by default. Give the containing button an accessible name.</p>
        </aside>
      </div>
    </div>
  );
}
