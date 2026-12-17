import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DocsBody, DocsDescription, DocsPage, DocsTitle, EditOnGitHub } from 'fumadocs-ui/layouts/docs/page';
import { SiteFooter } from '@/components/site-footer';
import { basePath, repository, siteUrl } from '@/lib/site';
import { source } from '@/lib/source';
import { getMDXComponents } from '@/mdx-components';

export default async function Page({ params }: { params: Promise<{ slug?: string[] }> }) {
  const page = source.getPage((await params).slug);
  if (!page) notFound();
  const MDX = page.data.body;
  return (
    <DocsPage
      toc={page.data.toc}
      full={page.data.full}
      footer={{ className: 'page-nav', children: <SiteFooter /> }}
    >
      <DocsTitle id="main" tabIndex={-1}>
        {page.data.title}
      </DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <MDX components={getMDXComponents()} />
      </DocsBody>
      <EditOnGitHub
        className="edit-on-github"
        href={`${repository}/edit/main/apps/docs/content/docs/${page.path}`}
      />
    </DocsPage>
  );
}

export function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata({ params }: { params: Promise<{ slug?: string[] }> }): Promise<Metadata> {
  const page = source.getPage((await params).slug);
  if (!page) notFound();
  const pageTitle = page.data.title === 'Bloxwap Icons' ? 'Documentation' : page.data.title;
  const socialTitle = `${pageTitle} · Bloxwap Icons`;
  const description = page.data.description;
  const canonical = `${siteUrl}${basePath}${page.url}/`;
  return {
    title: pageTitle,
    description,
    alternates: {
      canonical,
      types: {
        'text/plain': `${siteUrl}${basePath}/llms.txt`,
      },
    },
    openGraph: {
      title: socialTitle,
      description,
      url: canonical,
      type: 'website',
      locale: 'en_US',
      siteName: 'Bloxwap Icons',
    },
    twitter: {
      card: 'summary_large_image',
      site: '@bloxwap',
      title: socialTitle,
      description,
    },
  };
}
