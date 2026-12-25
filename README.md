<h1 align="center">Bloxwap Icons</h1>

<p align="center"><strong>Curated interface and Pro chart icons for React, React Native, and SVG. <a href="https://bloxwap.github.io/icons/">Browse the icon gallery</a>.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@bloxwap/icons"><img alt="npm version" src="https://img.shields.io/npm/v/@bloxwap/icons?style=flat-square&amp;color=blue"></a>
  <a href="https://www.npmjs.com/package/@bloxwap/icons"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@bloxwap/icons?style=flat-square&amp;color=blue"></a>
  <a href="https://github.com/bloxwap/icons/actions/workflows/ui-icons.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/bloxwap/icons/ui-icons.yml?branch=main&amp;label=CI&amp;style=flat-square"></a>
  <a href="https://bundlejs.com/?q=@bloxwap/icons"><img alt="Bundle size" src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fdeno.bundlejs.com%2F%3Fq%3D%40bloxwap%2Ficons&amp;query=%24.size.compressedSize&amp;label=minzipped+size&amp;style=flat-square&amp;color=blue"></a>
  <a href="packages/icons/LICENSE"><img alt="License" src="https://img.shields.io/npm/l/@bloxwap/icons?style=flat-square&amp;color=blue"></a>
</p>

## Features

- **One reviewed catalog.** Interface and Pro chart artwork share the same geometry across every renderer; neither Lucide nor the chart library is a runtime dependency.
- **React.** Native SVG elements with ordinary SVG props, configurable size, color, and stroke width, plus tree-shakeable barrel and per-icon entries.
- **React Native.** One `expo-image` view with an inline SVG source, without an icon font, network artwork requests, or a `react-native-svg` tree.
- **Other renderers.** Framework-independent definitions, SVG serialization, raw SVG files, and build-time manifest metadata use the same catalog.
- **Accessible by default.** Icons are decorative unless given an accessible name; web and native renderers expose the appropriate labeling props.
- **Separate image assets.** Token images, exchange logos, and brand artwork remain in the asset catalogs rather than the UI icon package.

## Installation

```sh
npm install @bloxwap/icons
```

The package is ESM-only with `sideEffects: false`. Web icons require React `>=19 <20`. Native icons require React Native `>=0.81 <1` and `expo-image` (`>=3 <4 || >=55 <59`, matching the version supported by the app's Expo SDK):

```sh
npx expo install expo-image
```

## Release status

`@bloxwap/icons@0.1.4` is published on npm as a pre-1.0 release; breaking changes may ship in minor versions until `1.0.0`.

## Usage

### React

```tsx
import {Check} from '@bloxwap/icons/react/check';

export function ConfirmButton() {
  return (
    <button aria-label="Confirm">
      <Check size={20} color="currentColor" />
    </button>
  );
}
```

Web barrel imports from `@bloxwap/icons/react` work with bundlers that tree-shake. Explicit per-icon entries are also available.

### React Native

```tsx
import {Check} from '@bloxwap/icons/native/check';

<Check size={20} color="#00c853" accessibilityLabel="Confirmed" />;
```

Prefer per-icon native imports so Metro does not load the whole catalog. Native rendering and caching tradeoffs are documented in the [package guide](packages/icons/README.md).

### SVG and other renderers

```ts
import {toSvg} from '@bloxwap/icons';
import {Check} from '@bloxwap/icons/definitions/check';

const svg = toSvg(Check, {color: 'currentColor', strokeWidth: 2});
```

Raw SVGs are exported from `@bloxwap/icons/svg/<name>.svg`, build-time catalog metadata from `@bloxwap/icons/manifest`, and the audited consumer inventory from `@bloxwap/icons/usage`. Import individual icons directly; there is deliberately no global runtime icon-name registry. Pro chart components use a `Pro` prefix and `pro-` filenames; their default stroke width is 1.5, while interface icons default to 2.

Icons are decorative by default. Name the containing control, or add `aria-label` on web or `accessibilityLabel` on native when the icon has independent meaning.

## Documentation

Browse the [interactive icon gallery](https://bloxwap.github.io/icons/) and read the [documentation](https://bloxwap.github.io/icons/docs/) for searchable previews, installation, React and React Native guides, accessibility, and SVG downloads.

See the [package guide](packages/icons/README.md) for native rendering and catalog details, and [`MIGRATION.md`](MIGRATION.md) for consumer migration notes and native rendering tradeoffs. The docs use Fumadocs and Next.js, with Markdown/MDX source in [`apps/docs/content/docs`](apps/docs/content/docs); see the [docs app guide](apps/docs/README.md) for browser tests, static preview, and GitHub Pages setup.

## Development

This repository is a pnpm workspace. Use Node.js 24+ and pnpm 11.1.0, matching CI.

| Path | Purpose |
| --- | --- |
| [`packages/icons`](packages/icons/README.md) | Published `@bloxwap/icons` package, catalog, generated renderers, and SVGs |
| [`apps/docs`](apps/docs/README.md) | Documentation site and interactive icon gallery |
| [`assets`](assets) | Token, exchange, brand, and other image assets |
| [`src`](src) | Express asset server |

Install and verify the UI package from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @bloxwap/icons build
pnpm --filter @bloxwap/icons check
pnpm --filter @bloxwap/icons test
node scripts/pack-ui-icons.mjs
```

Run `pnpm coverage` for full package and repository test coverage, or `pnpm bench` for package benchmarks. The pack script writes a versioned archive to `artifacts/`. See the [native fixture](fixtures/native/README.md) for device checks and the [verification report](evidence/verification.md) for recorded results and limits.

Run the docs locally at `http://127.0.0.1:3909`, or build and check the GitHub Pages export:

```sh
pnpm docs:dev
NEXT_PUBLIC_BASE_PATH=/icons pnpm docs:build
NEXT_PUBLIC_BASE_PATH=/icons pnpm docs:check
```

Normal docs builds use the committed catalog and usage snapshot. To refresh that snapshot from sibling checkouts, run:

```sh
node scripts/sync-consumer-icons.mjs ../monorepo ../chart-ts
pnpm --filter @bloxwap/icons build
pnpm --filter @bloxwap/icons check
pnpm --filter @bloxwap/icons test
```

Review the resulting catalog and usage diff before release.

### Releases

Push an `icons-v<version>` tag matching `packages/icons/package.json`. CI verifies generated files, types, tests, and the package archive before publishing that archive to npm. Stable versions use `latest`; prereleases use `next`. Manual workflow runs validate a release tag and default to a dry run.

The `build` and `publish` jobs run on `ubuntu-24.04` (with `publish` gated by the self-hosted macOS `security` scan); `publish` verifies the packed archive's SHA-256 digest, authenticates with an organization `NPM_TOKEN`, and disables automatic provenance (`NPM_CONFIG_PROVENANCE=false`). npm's [direct publishing deprecation for granular tokens](https://docs.npmjs.com/about-access-tokens/#direct-publishing-is-being-deprecated) requires migrating this flow before January 2027; see [the workflow](.github/workflows/publish_npm.yml) for its current authentication and runner requirements.

## Asset server

The separate Express and Sharp server resizes local and fetched images, with Redis caching and S3-compatible storage. Configure its services through [`example.env`](example.env); the UI package and docs do not require these credentials.

Exchange and crypto card images use canonical asset names:

```text
/icons/exchanges/binance?w=48&h=48
/icons/crypto-cards/coinbase-one?w=48&h=48
```

Token icons resolve the schema 2 `tokenlist/coingecko-catalog-v2.json` catalog through the DefiLlama SDK cache. The catalog supplies names, logo URLs, and contract/platform mappings keyed by CoinGecko ID. Local icons and existing image caches retain precedence; there is no `logos.json` or `all.json` fallback.

Verify token catalog mappings with:

```sh
pnpm build && node --test tests/token-catalog.test.cjs
```

Run `pnpm check` to build both the package and asset server, typecheck, and run all test suites (or `pnpm test` after building `@bloxwap/icons`).

## License

The `@bloxwap/icons` UI package is licensed under [ISC AND MIT](packages/icons/LICENSE), with artwork attribution in [NOTICE](packages/icons/NOTICE) (Lucide ISC, Feather MIT, `chart-ts` MIT, and Bloxwap ISC). The root asset-server package declares [ISC](package.json).
