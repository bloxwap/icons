'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronDown } from '@bloxwap/icons/react/chevron-down';
import { Search } from '@bloxwap/icons/react/search';
import { useSearchContext } from 'fumadocs-ui/contexts/search';
import { assetUrl, repository } from '@/lib/site';

const NAV_LINKS = [
  { text: 'Docs', href: '/docs/', external: false },
  { text: 'Icons', href: '/#icons', external: false },
  { text: 'Bloxwap', href: 'https://bloxwap.github.io/', external: true },
] as const;

function GitHubIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

export function HomeLayout({ children }: { children: ReactNode }) {
  const { enabled, hotKey, setOpenSearch } = useSearchContext();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  return (
    <div id="nd-home-layout" className="flex flex-1 flex-col [--fd-layout-width:1400px]">
      <header id="nd-nav" className="sticky top-0 z-40 h-14">
        <div
          className={[
            'backdrop-blur-lg border-b transition-colors *:mx-auto *:max-w-(--fd-layout-width) bg-fd-background/80',
            menuOpen && 'max-lg:rounded-b-2xl max-lg:shadow-lg',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <nav aria-label="Main" className="flex h-14 w-full items-center px-4">
            <Link href="/" className="inline-flex items-center gap-2.5 font-semibold">
              <span className="brand">
                <img src={assetUrl('/logos/bloxwap-icon-green.svg')} alt="Bloxwap" width={28} height={28} />
                <span className="brand-product">Icons</span>
              </span>
            </Link>
            <ul className="flex flex-row items-center gap-2 px-6 max-sm:hidden">
              {NAV_LINKS.map(item => (
                <li key={item.href} className="list-none text-sm">
                  {item.external ? (
                    <a
                      href={item.href}
                      rel="noreferrer noopener"
                      target="_blank"
                      className="inline-flex items-center gap-1 p-2 text-fd-muted-foreground transition-colors hover:text-fd-accent-foreground"
                    >
                      {item.text}
                    </a>
                  ) : (
                    <Link
                      href={item.href}
                      className="inline-flex items-center gap-1 p-2 text-fd-muted-foreground transition-colors hover:text-fd-accent-foreground"
                    >
                      {item.text}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
            <div className="flex flex-1 flex-row items-center justify-end gap-1.5 max-lg:hidden">
              {enabled && (
                <button
                  type="button"
                  data-search-full=""
                  className="inline-flex w-full max-w-[240px] items-center gap-2 rounded-full border bg-fd-secondary/50 p-1.5 ps-2.5 text-sm text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground"
                  onClick={() => setOpenSearch(true)}
                >
                  <Search size={16} aria-hidden="true" className="size-4" />
                  Search
                  <div className="ms-auto inline-flex gap-0.5">
                    {hotKey.map((k, i) => (
                      <kbd key={i} className="rounded-md border bg-fd-background px-1.5">
                        {k.display}
                      </kbd>
                    ))}
                  </div>
                </button>
              )}
              <ul className="flex flex-row items-center gap-2">
                <li className="list-none -mx-1 first:ms-0 last:me-0">
                  <a
                    href={repository}
                    rel="noreferrer noopener"
                    target="_blank"
                    aria-label="GitHub"
                    className="inline-flex items-center justify-center rounded-md p-1.5 text-sm font-medium transition-colors duration-100 hover:bg-fd-accent hover:text-fd-accent-foreground [&_svg]:size-5"
                  >
                    <GitHubIcon />
                  </a>
                </li>
              </ul>
            </div>
            <div className="ms-auto -me-1.5 flex flex-row items-center lg:hidden">
              {enabled && (
                <button
                  type="button"
                  data-search=""
                  aria-label="Open Search"
                  className="inline-flex items-center justify-center rounded-md p-2 text-sm font-medium transition-colors duration-100 hover:bg-fd-accent hover:text-fd-accent-foreground [&_svg]:size-4.5"
                  onClick={() => setOpenSearch(true)}
                >
                  <Search size={18} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                aria-label="Toggle Menu"
                aria-expanded={menuOpen}
                aria-controls="nd-nav-menu"
                data-state={menuOpen ? 'open' : 'closed'}
                className="group inline-flex items-center justify-center rounded-md p-1.5 text-sm font-medium transition-colors duration-100 hover:bg-fd-accent hover:text-fd-accent-foreground data-[state=open]:bg-fd-accent/50 [&_svg]:size-5.5"
                onClick={() => setMenuOpen(open => !open)}
              >
                <ChevronDown
                  size={22}
                  aria-hidden="true"
                  className="transition-transform duration-300 group-data-[state=open]:rotate-180"
                />
              </button>
            </div>
          </nav>
          {menuOpen && (
            <div id="nd-nav-menu" className="flex flex-col p-4 sm:flex-row sm:items-center sm:justify-end lg:hidden">
              {NAV_LINKS.map(item =>
                item.external ? (
                  <a
                    key={item.href}
                    href={item.href}
                    rel="noreferrer noopener"
                    target="_blank"
                    onClick={() => setMenuOpen(false)}
                    className="inline-flex items-center gap-2 py-1.5 transition-colors hover:text-fd-muted-foreground sm:hidden"
                  >
                    {item.text}
                  </a>
                ) : (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMenuOpen(false)}
                    className="inline-flex items-center gap-2 py-1.5 transition-colors hover:text-fd-muted-foreground sm:hidden"
                  >
                    {item.text}
                  </Link>
                ),
              )}
              <div className="-ms-1.5 flex flex-row items-center gap-2 max-sm:mt-2">
                <a
                  href={repository}
                  rel="noreferrer noopener"
                  target="_blank"
                  aria-label="GitHub"
                  onClick={() => setMenuOpen(false)}
                  className="inline-flex items-center justify-center rounded-md p-1.5 text-sm font-medium transition-colors duration-100 hover:bg-fd-accent hover:text-fd-accent-foreground [&_svg]:size-5"
                >
                  <GitHubIcon />
                </a>
              </div>
            </div>
          )}
        </div>
      </header>
      {children}
    </div>
  );
}
