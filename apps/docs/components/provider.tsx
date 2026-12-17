'use client';

import { lazy, type ReactNode } from 'react';
import { RootProvider } from 'fumadocs-ui/provider/next';

// Defer Orama search runtime, dialog UI, and search.json until the user opens search.
const StaticSearch = lazy(() => import('./search'));

export function Provider({ children }: { children: ReactNode }) {
  return (
    <RootProvider theme={{ enabled: false }} search={{ SearchDialog: StaticSearch, preload: false }}>
      {children}
    </RootProvider>
  );
}
