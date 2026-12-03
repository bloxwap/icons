import type { CatalogIcon } from '@/lib/catalog';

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
      dangerouslySetInnerHTML={{ __html: icon.body }}
    />
  );
}
