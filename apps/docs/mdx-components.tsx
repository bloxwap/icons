import defaults from 'fumadocs-ui/mdx';
import type { MDXComponents } from 'mdx/types';
import type { ComponentPropsWithoutRef } from 'react';

export function getMDXComponents(components?: MDXComponents): MDXComponents {
  return {
    ...defaults,
    table: (props: ComponentPropsWithoutRef<'table'>) => (
      <div className="docs-table-scroll prose-no-margin" role="region" aria-label="Scrollable table" tabIndex={0}>
        <table {...props} />
      </div>
    ),
    ...components,
  };
}

export const useMDXComponents = getMDXComponents;
