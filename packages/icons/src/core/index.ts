/** Geometry is independent of React and of the platform renderer. */
export interface IconDefinition {
  readonly name: string;
  readonly body: string;
  /** Default stroke in the 24-unit grid; chart artwork uses 1.5. */
  readonly strokeWidth?: number;
}

export interface IconPaint {
  color?: string;
  fill?: string;
  strokeWidth?: number;
  strokeLinecap?: 'butt' | 'round' | 'square';
  strokeLinejoin?: 'miter' | 'round' | 'bevel';
}

export const ICON_SIZE = 24;
export const ICON_STROKE_WIDTH = 2;

const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
};
const UNSAFE_ATTR = /[&<>"']/;
const XML_CONTROL = /[\x00-\x08\x0B\x0C\x0E-\x1F]/g;
const SURROGATE = /[\uD800-\uDFFF]/;
const escapeAttribute = (value: unknown) => {
  let text: string;
  if (typeof value === 'string') text = value;
  else {
    try { text = String(value); } catch { text = ''; }
  }
  text = text.replace(XML_CONTROL, '');
  return UNSAFE_ATTR.test(text) ? text.replace(/[&<>"']/g, character => HTML_ENTITIES[character]!) : text;
};
const sanitizeSurrogates = (value: string) =>
  SURROGATE.test(value)
    ? value.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, pair => (pair.length === 2 ? pair : '\uFFFD'))
    : value;
const STROKE_LINECAPS = new Set<string>(['butt', 'round', 'square']);
const STROKE_LINEJOINS = new Set<string>(['miter', 'round', 'bevel']);

/** An SVG document, suitable for an image source, server response, or export. */
export function toSvg(definition: IconDefinition, paint?: IconPaint): string {
  if (!definition || typeof definition !== 'object' || typeof definition.body !== 'string') {
    throw new TypeError('definition must have a string body');
  }
  const strokeWidth = paint?.strokeWidth ?? definition.strokeWidth ?? ICON_STROKE_WIDTH;
  if (typeof strokeWidth !== 'number' || !Number.isFinite(strokeWidth) || strokeWidth < 0) {
    throw new RangeError('strokeWidth must be finite and nonnegative');
  }
  const strokeLinecap = paint?.strokeLinecap ?? 'round';
  if (!STROKE_LINECAPS.has(strokeLinecap)) throw new RangeError('strokeLinecap must be butt, round, or square');
  const strokeLinejoin = paint?.strokeLinejoin ?? 'round';
  if (!STROKE_LINEJOINS.has(strokeLinejoin)) throw new RangeError('strokeLinejoin must be miter, round, or bevel');
  const color = paint?.color == null ? 'currentColor' : escapeAttribute(paint.color);
  const fill = paint?.fill == null ? 'none' : escapeAttribute(paint.fill);
  return sanitizeSurrogates(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" color="${color}" fill="${fill}" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="${strokeLinecap}" stroke-linejoin="${strokeLinejoin}">${definition.body}</svg>`,
  );
}

/** URI-encode XML so # colors and accessibility text cannot break the source. */
export function toDataUri(definition: IconDefinition, paint?: IconPaint): string {
  return `data:image/svg+xml,${encodeURIComponent(toSvg(definition, paint))}`;
}
