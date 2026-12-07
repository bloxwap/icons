import type { CatalogIcon } from '@/lib/catalog';

const markupCache = new Map<string, { __html: string }>();

function cachedMarkup(body: string): { __html: string } {
  let entry = markupCache.get(body);
  if (!entry) {
    entry = { __html: body };
    markupCache.set(body, entry);
  }
  return entry;
}

export function IconArt({
  icon,
  size = 24,
  stroke,
  color = 'currentColor',
}: {
  icon: Pick<CatalogIcon, 'body' | 'strokeWidth'>;
  size?: number;
  stroke?: number;
  color?: string;
}) {
  // Geometry comes only from the reviewed package catalog, never from user input.
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      color={color}
      stroke={color}
      strokeWidth={stroke ?? icon.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      dangerouslySetInnerHTML={cachedMarkup(icon.body)}
    />
  );
}
