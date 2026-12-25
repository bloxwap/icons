import {createElement, type ReactNode, type Ref} from 'react';
import {Image, type ImageProps} from 'expo-image';
import {ICON_STROKE_WIDTH, type IconDefinition, type IconPaint} from '../core/index.js';
import {resolveIconSource} from './source.js';

export interface IconProps extends Omit<ImageProps, 'source' | 'children' | 'tintColor' | 'ref' | 'width' | 'height'>, IconPaint {
  size?: number;
  width?: number;
  height?: number;
  absoluteStrokeWidth?: boolean;
  ref?: Ref<Image>;
}
export type IconComponent = (props: IconProps) => ReactNode;

type BoxStyle = Readonly<{width: number; height: number; flexShrink: 0}>;
const MAX_SIZE_STYLES = 64;
const squareStyles = new Map<number, BoxStyle>();

function boxStyle(width: number, height: number): BoxStyle {
  if (width !== height) return {width, height, flexShrink: 0};
  let cached = squareStyles.get(width);
  if (!cached) {
    cached = Object.freeze({width, height, flexShrink: 0});
    if (squareStyles.size < MAX_SIZE_STYLES) squareStyles.set(width, cached);
  }
  return cached;
}

/** One native image view; no path views, fonts, network requests or SVG parser in JS. */
export function createIcon(definition: IconDefinition): IconComponent {
  const defaultStroke = definition.strokeWidth ?? ICON_STROKE_WIDTH;
  function Icon({size = 24, width = size, height = size, color = '#000000', fill = 'none',
    strokeWidth = defaultStroke, strokeLinecap = 'round', strokeLinejoin = 'round', absoluteStrokeWidth = false,
    style, accessibilityLabel, accessible = !!accessibilityLabel, ...props}: IconProps = {}) {
    if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) return null;
    const resolvedColor = color ?? '#000000';
    const resolvedFill = fill ?? 'none';
    const resolvedStrokeWidth = strokeWidth ?? defaultStroke;
    const resolvedStroke = absoluteStrokeWidth ? resolvedStrokeWidth * 24 / Math.min(width, height) : resolvedStrokeWidth;
    // Native tint respects the host's React Native color space (including iOS P3).
    // On iOS Expo rasterizes tinted SVGs at the view size; the source stays vector.
    // Explicit two-color fills use SVG paint instead.
    const tinted = resolvedFill === 'none' || resolvedFill === 'currentColor' || resolvedFill === resolvedColor;
    let source;
    try {
      source = resolveIconSource(
        definition,
        tinted ? '#000000' : resolvedColor,
        tinted && resolvedFill !== 'none' ? '#000000' : resolvedFill,
        resolvedStroke,
        strokeLinecap ?? 'round',
        strokeLinejoin ?? 'round',
      );
    } catch {
      return null;
    }
    const layoutStyle = boxStyle(width, height);
    return createElement(Image, {
      accessible, accessibilityLabel, accessibilityRole: accessible ? 'image' : undefined,
      accessibilityElementsHidden: !accessible, importantForAccessibility: accessible ? 'yes' : 'no-hide-descendants',
      pointerEvents: 'none', cachePolicy: 'memory', transition: 0, contentFit: 'contain',
      ...props, source, tintColor: tinted ? resolvedColor : undefined,
      style: style === undefined ? layoutStyle : [layoutStyle, style],
    });
  }
  Icon.displayName = `${definition.name}Icon`;
  return Icon;
}
