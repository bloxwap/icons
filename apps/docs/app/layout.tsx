import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { BloxwapSans } from '@bloxwap/font/sans';
import { BloxwapMono } from '@bloxwap/font/mono';
import { tokens } from '@bloxwap/hig-tokens';
import { Provider } from '@/components/provider';
import { basePath, siteUrl } from '@/lib/site';
import './global.css';
const siteTitle = 'Bloxwap Icons — One library. Every interface.';
const siteDescription =
  'Explore the Bloxwap icon library. Consistent vector icons for React, React Native, and SVG, with a searchable catalog and ready-to-use examples.';
const homeUrl = `${siteUrl}${basePath}/`;
const image = { url: new URL(`${basePath}/og.png`, siteUrl).href, width: 1200, height: 630 };

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: tokens.colors.background.srgb,
  colorScheme: 'dark',
};

export const metadata: Metadata = {
  metadataBase: new URL(homeUrl),
  title: {
    default: siteTitle,
    template: '%s · Bloxwap Icons',
  },
  description: siteDescription,
  alternates: {
    canonical: homeUrl,
    types: {
      'text/plain': `${homeUrl}llms.txt`,
    },
  },
  icons: {
    icon: [{ url: `${basePath}/icon.svg`, type: 'image/svg+xml' }],
  },
  openGraph: {
    title: siteTitle,
    description: siteDescription,
    url: homeUrl,
    type: 'website',
    locale: 'en_US',
    siteName: 'Bloxwap Icons',
    images: [image],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@bloxwap',
    title: siteTitle,
    description: siteDescription,
    images: [image],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      dir="ltr"
      className={`${BloxwapSans.variable} ${BloxwapMono.variable} dark`}
      style={{ colorScheme: 'dark' }}
      suppressHydrationWarning
    >
      <body className="flex min-h-screen flex-col antialiased">
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
