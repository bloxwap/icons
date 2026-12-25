import Link from 'next/link';
import { ArrowDown } from '@bloxwap/icons/react/arrow-down';
import { ArrowRight } from '@bloxwap/icons/react/arrow-right';
import { HomeLayout } from '@/components/home-layout';
import { compactCatalogIcon, getIcons, getRepositoryBaseUrls, packageVersion } from '@/lib/catalog';
import { IconArt } from '@/components/icon-art';
import { IconBrowser } from '@/components/icon-browser';
import { InstallCommand } from '@/components/install-command';
import { CopyIconButton } from '@/components/copy-icon-button';
import { SiteFooter } from '@/components/site-footer';

const FEATURED_NAMES = [
  'arrow-up-right',
  'layers',
  'globe',
  'zap',
  'pro-chart-candlestick',
  'wallet',
  'shield-check',
  'coins',
  'terminal',
  'pro-fib',
  'activity',
  'code',
  'star',
  'pro-trendline',
  'orbit',
];
const EXAMPLE_CODE = `import { Wallet } from '@bloxwap/icons/react/wallet';\n\n<button aria-label="Open wallet">\n  <Wallet size={24} />\n</button>`;

export default function Home() {
  const icons = getIcons();
  const repoBaseUrls = getRepositoryBaseUrls();
  const iconsByName = new Map(icons.map(icon => [icon.name, icon]));
  const featured = FEATURED_NAMES.flatMap(name => {
    const icon = iconsByName.get(name);
    return icon ? [icon] : [];
  });
  return (
    <HomeLayout>
      <main className="home" id="main" tabIndex={-1}>
        <section className="hero">
          <div className="hero-copy">
            <p className="eyebrow">
              <span className="status-dot" /> @BLOXWAP/ICONS · v{packageVersion}
            </p>
            <h1>
              One library.
              <br />
              <span>Every interface.</span>
            </h1>
            <p className="hero-description">Search the icons we use in Bloxwap, from wallet actions to chart tools. Copy an SVG or import a component for React or React Native.</p>
            <div className="hero-actions">
              <a href="#icons" className="hig-button">
                Explore the icons <ArrowDown size={16} />
              </a>
              <Link href="/docs/getting-started" className="hig-button" data-intent="secondary">
                Start building <ArrowRight size={16} />
              </Link>
            </div>
            <InstallCommand />
            <div className="hero-facts">
              <span>
                <strong>{icons.length}</strong> icons
              </span>
              <span>
                <strong>24 × 24</strong> grid
              </span>
              <span>
                <strong>3</strong> ways to build
              </span>
            </div>
          </div>
          <div className="hero-art" role="img" aria-label="A selection from the Bloxwap icon collection">
            <div className="hero-art-grid">
              {featured.map((icon, index) => (
                <div key={icon.name} className={index === 5 ? 'hero-icon hero-icon-active' : 'hero-icon'}>
                  <IconArt icon={icon} size={index === 5 ? 44 : 32} />
                </div>
              ))}
            </div>
            <div className="hero-art-caption">
              <span className="status-dot" /> ONE CATALOG. SHARED GEOMETRY.<span>24 / 2</span>
            </div>
          </div>
        </section>
        <section id="icons" className="catalog-section" aria-labelledby="icons-title">
          <div className="section-heading">
            <div>
              <p className="eyebrow">USED IN BLOXWAP + PRO CHARTS</p>
              <h2 id="icons-title">Find your next icon.</h2>
            </div>
            <p>
              Pick an icon. Make it yours.
              <br /> Copy the code and keep building.
            </p>
          </div>
          <IconBrowser icons={icons.map(compactCatalogIcon)} repoBaseUrls={repoBaseUrls} />
        </section>
        <section className="start-grid" aria-labelledby="usage-title">
          <div>
            <p className="eyebrow">REACT · REACT NATIVE · SVG</p>
            <h2 id="usage-title">
              Same shape.
              <br />
              Wherever you ship.
            </h2>
            <p>
              Import just the icons you use. Every renderer draws from the same reviewed catalog, with size, color, and
              stroke in your hands.
            </p>
            <Link href="/docs/react" className="text-link">
              Read the React guide ↗
            </Link>
          </div>
          <figure className="code-window">
            <figcaption className="code-toolbar">
              <span className="window-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span>your-interface.tsx</span>
              <span className="code-actions">
                <span className="code-language">REACT</span>
                <CopyIconButton text={EXAMPLE_CODE} ariaLabel="Copy example code" />
              </span>
            </figcaption>
            <pre tabIndex={0}>
              <code>
                <span className="syntax-keyword">import</span> {'{ '}
                <span className="syntax-type">Wallet</span>
                {' } '}
                <span className="syntax-keyword">from</span>
                {'\n  '}
                <span className="syntax-string">{`'@bloxwap/icons/react/wallet'`}</span>;{'\n\n'}
                <span className="syntax-muted">{'// A little clarity for your next action.'}</span>
                {'\n'}
                {'<button aria-label="Open wallet">\n  <'}
                <span className="syntax-type">Wallet</span>
                {' size={24} />\n</button>'}
              </code>
            </pre>
            <p className="code-status">
              <span aria-hidden="true" />
              Tree-shakable subpath import · 24 × 24 grid
            </p>
          </figure>
        </section>
        <section className="start-grid" aria-labelledby="docs-title">
          <div>
            <p className="eyebrow">DOCUMENTATION</p>
            <h2 id="docs-title">
              Small details.
              <br />A clear starting point.
            </h2>
            <p>Everything you need to put the library to work, from installation to accessible interfaces.</p>
          </div>
          <div className="guide-links">
            {[
              ['/docs/getting-started', '01', 'Getting started', 'Install the package and add your first icon.'],
              ['/docs/react-native', '02', 'Go native', 'Use the same catalog in your Expo app.'],
              ['/docs/accessibility', '03', 'Make it meaningful', 'Labels, decorative icons, and interactive controls.'],
              ['/docs/assets', '04', 'Working with assets', 'SVG exports, brand artwork, and attribution.'],
            ].map(([href, number, title, description]) => (
              <Link href={href} key={href}>
                <span>{number}</span>
                <div>
                  <h3>{title}</h3>
                  <p>{description}</p>
                </div>
                <ArrowRight size={16} />
              </Link>
            ))}
          </div>
        </section>
      </main>
      <SiteFooter />
    </HomeLayout>
  );
}
