'use client';

import { useRef } from 'react';
import { useDocsSearch } from 'fumadocs-core/search/client';
import { staticClient } from 'fumadocs-core/search/client/orama-static';
import {
  SearchDialog,
  SearchDialogClose,
  SearchDialogContent,
  SearchDialogHeader,
  SearchDialogIcon,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogOverlay,
  type SharedProps,
} from 'fumadocs-ui/components/dialog/search';
import { Alert, EmptyState } from '@bloxwap/hig-react/status';
import { assetUrl } from '@/lib/site';

const searchClient = staticClient({ from: assetUrl('/search.json') });

function NoResults() {
  return (
    <div className="search-state" role="status">
      <EmptyState
        title="No matching pages"
        description="Try an icon topic such as React, React Native, accessibility, or SVG assets."
      />
    </div>
  );
}

export default function StaticSearch(props: SharedProps) {
  const openerRef = useRef<HTMLElement | null>(null);
  const { search, setSearch, query } = useDocsSearch({ client: searchClient });

  return (
    <SearchDialog search={search} onSearchChange={setSearch} isLoading={query.isLoading} {...props}>
      <SearchDialogOverlay className="search-overlay" />
      <SearchDialogContent
        className="search-dialog"
        onOpenAutoFocus={() => {
          openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={event => {
          if (openerRef.current?.isConnected) {
            event.preventDefault();
            openerRef.current.focus();
          }
        }}
      >
        <SearchDialogHeader className="search-header">
          <SearchDialogIcon />
          <SearchDialogInput aria-label="Search documentation" />
          <SearchDialogClose />
        </SearchDialogHeader>
        <span role="status" className="hig-sr-only">
          {query.isLoading ? 'Searching documentation…' : ''}
        </span>
        {query.error ? (
          <div className="search-state">
            <Alert title="Search is unavailable" severity="error">
              <p>
                Browse the documentation using the sidebar, or open{' '}
                <a className="hig-link" href={assetUrl('/llms.txt')}>
                  llms.txt
                </a>{' '}
                for a plain list of pages.
              </p>
            </Alert>
          </div>
        ) : (
          <SearchDialogList className="search-results" items={query.data === 'empty' ? null : query.data} Empty={NoResults} />
        )}
      </SearchDialogContent>
    </SearchDialog>
  );
}
