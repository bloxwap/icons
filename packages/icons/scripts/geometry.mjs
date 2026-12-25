import {optimize} from 'svgo';

const tags = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const attributes = new Set(['d', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'points', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule', 'clip-rule', 'pathLength', 'stroke-dasharray']);
const numberPattern = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g;
const xmlControl = /[\x00-\x08\x0B\x0C\x0E-\x1F]/;
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

// Convert line/polyline/polygon to path so SVGO's mergePaths can combine them,
// while leaving circle/rect/ellipse untouched for hosts that apply fill directly.
const convertLinesToPath = {
  name: 'convert-lines-to-path',
  fn: () => ({
    element: {
      enter(node) {
        if (node.name === 'line') {
          const {x1 = '0', y1 = '0', x2 = '0', y2 = '0', ...rest} = node.attributes;
          node.name = 'path';
          node.attributes = {...rest, d: `M${x1} ${y1}L${x2} ${y2}`};
        } else if ((node.name === 'polyline' || node.name === 'polygon') && node.attributes.points) {
          const coords = node.attributes.points.match(numberPattern);
          if (coords && coords.length >= 4 && coords.length % 2 === 0) {
            const {points: _, ...rest} = node.attributes;
            const segments = [];
            for (let i = 0; i < coords.length; i += 2) {
              segments.push(`${i === 0 ? 'M' : 'L'}${coords[i]} ${coords[i + 1]}`);
            }
            if (node.name === 'polygon') segments.push('Z');
            node.name = 'path';
            node.attributes = {...rest, d: segments.join('')};
          }
        }
      },
    },
  }),
};

export function optimizeIcon(icon, optimizer = optimize) {
  if (!icon || typeof icon !== 'object' || !Array.isArray(icon.nodes) || icon.nodes.length === 0) {
    throw new Error(`Unsupported geometry in ${icon?.name}`);
  }
  const strokeWidth = icon.strokeWidth ?? 2;
  if (typeof strokeWidth !== 'number' || !Number.isFinite(strokeWidth) || strokeWidth < 0) {
    throw new Error(`Invalid strokeWidth in ${icon.name}`);
  }
  for (const entry of icon.nodes) {
    if (!Array.isArray(entry) || entry.length < 2) {
      throw new Error(`Unsupported geometry in ${icon.name}`);
    }
    const [tag, attrs] = entry;
    if (
      !tags.has(tag) ||
      !attrs ||
      typeof attrs !== 'object' ||
      Array.isArray(attrs) ||
      Object.entries(attrs).some(
        ([key, value]) =>
          !attributes.has(key) ||
          (typeof value === 'string' ? xmlControl.test(value) : typeof value !== 'number' || !Number.isFinite(value)),
      )
    ) {
      throw new Error(`Unsupported geometry in ${icon.name}`);
    }
  }
  const body = icon.nodes.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([key, value]) => `${key}="${escape(value)}"`).join(' ')}/>`).join('');
  const document = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  let nodes;
  const optimized = optimizer(document, {multipass: true, plugins: [
    convertLinesToPath,
    {name: 'preset-default', params: {overrides: {
      // Apple's SVG decoder misreads packed arc flags. Keep them separated.
      convertPathData: {noSpaceAfterFlags: false, floatPrecision: 3},
      // A circle must remain a circle when the host deliberately applies fill.
      convertShapeToPath: false,
    }}},
    {name: 'capture-geometry', fn: () => ({root: {exit(root) {
      const svg = root.children.find(node => node.name === 'svg');
      if (!svg) throw new Error(`Missing svg root in ${icon.name}`);
      nodes = svg.children.filter(node => node.type === 'element').map(node => {
        if (!tags.has(node.name)) throw new Error(`Unexpected optimized node ${node.name}`);
        if (Object.keys(node.attributes).some(key => !attributes.has(key))) {
          throw new Error(`Unexpected optimized attribute in ${icon.name}`);
        }
        return [node.name, node.attributes];
      });
    }}})},
  ]}).data;
  const openEnd = optimized.indexOf('>');
  const closeStart = optimized.lastIndexOf('</svg>');
  const optimizedBody = closeStart > openEnd ? optimized.slice(openEnd + 1, closeStart) : '';
  if (!nodes || nodes.length === 0 || !optimizedBody) {
    throw new Error(`Empty optimized geometry in ${icon.name}`);
  }
  return {nodes, body: optimizedBody, svg: optimized};
}
