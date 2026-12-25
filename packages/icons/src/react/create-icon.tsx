import {createElement, type ReactNode, type Ref, type SVGProps} from 'react';

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'ref'> {
  size?: number | string;
  absoluteStrokeWidth?: boolean;
  ref?: Ref<SVGSVGElement>;
}
export type IconComponent = (props: IconProps) => ReactNode;

const NON_SCALING_STYLE = Object.freeze({'--bloxwap-icon-vector-effect': 'non-scaling-stroke'}) as SVGProps<SVGSVGElement>['style'];
const VECTOR_EFFECT = 'var(--bloxwap-icon-vector-effect, none)';

/** Non-overloaded SVG primitive helper to keep typechecking fast and generated modules compact. */
export function el(tag: string, props: Record<string, string | number>): ReactNode {
  return createElement(tag, {...props, vectorEffect: VECTOR_EFFECT});
}

/** Generated children are created once per module, not mapped on every render. */
export function createIcon(name: string, geometry: ReactNode, defaultStrokeWidth = 2): IconComponent {
  const baseClassName = `bloxwap-icon bloxwap-icon-${name}`;
  function Icon({size = 24, color = 'currentColor', strokeWidth = defaultStrokeWidth,
    absoluteStrokeWidth = false, children, className, ...props}: IconProps = {}) {
    const named = !!(props['aria-label'] || props['aria-labelledby']);
    const svgProps: SVGProps<SVGSVGElement> = {
      xmlns: 'http://www.w3.org/2000/svg', width: size, height: size,
      viewBox: '0 0 24 24', fill: 'none', color, stroke: color, strokeWidth,
      strokeLinecap: 'round', strokeLinejoin: 'round', focusable: false,
      'aria-hidden': named ? undefined : true, role: named ? 'img' : undefined,
      ...props,
      className: className ? `${baseClassName} ${className}` : baseClassName,
    };
    // vector-effect works with CSS sizes and non-square dimensions too.
    if (absoluteStrokeWidth) {
      svgProps.style = props.style ? {...props.style, ...NON_SCALING_STYLE} : NON_SCALING_STYLE;
    }
    return children === undefined
      ? createElement('svg', svgProps, geometry)
      : createElement('svg', svgProps, geometry, children);
  }
  Icon.displayName = `${name}Icon`;
  return Icon;
}
