'use client';

import { lazy, type ReactNode } from 'react';
import { NextProvider } from 'fumadocs-core/framework/next';
import { SearchProvider } from 'fumadocs-ui/contexts/search';

// Defer Orama search runtime, dialog UI, and search.json until the user opens search.
const StaticSearch = lazy(() => import('./search'));

export function Provider({ children }: { children: ReactNode }) {
  return (
    <NextProvider>
      <SearchProvider SearchDialog={StaticSearch} preload={false}>
        {children}
      </SearchProvider>
    </NextProvider>
  );
}
