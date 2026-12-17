import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight } from '@bloxwap/icons/react/arrow-right';
import { HomeLayout } from '@/components/home-layout';
import { SiteFooter } from '@/components/site-footer';
import { assetUrl } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Page not found',
  description:
    'The page you are looking for could not be found. Browse the Bloxwap Icons catalog or open the documentation.',
  robots: { index: false },
  alternates: { canonical: null },
  openGraph: null,
  twitter: null,
};

export default function NotFound() {
  return (
    <HomeLayout>
      <main id="main" tabIndex={-1} className="not-found">
        <p className="eyebrow">404 / PAGE NOT FOUND</p>
        <h1>This icon is off the grid.</h1>
        <p>The page you are looking for could not be found. Head back to the icon catalog or open the documentation.</p>
        <Link className="hig-button" data-intent="primary" href="/">
          Back to the icons <ArrowRight size={16} aria-hidden="true" />
        </Link>
        <nav className="not-found-links" aria-label="Site indexes">
          <Link href="/">Home</Link>
          <Link href="/docs/">Documentation</Link>
          <a href={assetUrl('/llms.txt')}>llms.txt</a>
          <a href={assetUrl('/sitemap.xml')}>Sitemap</a>
        </nav>
      </main>
      <SiteFooter />
    </HomeLayout>
  );
}
