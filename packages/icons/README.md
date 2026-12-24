<h1 align="center">Bloxwap Icons</h1>

<p align="center"><strong>Curated interface and Pro chart icons for React, React Native, and SVG. <a href="https://bloxwap.github.io/icons/">Browse the icon gallery</a>.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@bloxwap/icons"><img alt="npm version" src="https://img.shields.io/npm/v/@bloxwap/icons?style=flat-square&amp;color=blue"></a>
  <a href="https://www.npmjs.com/package/@bloxwap/icons"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@bloxwap/icons?style=flat-square&amp;color=blue"></a>
  <a href="https://github.com/bloxwap/icons/actions/workflows/ui-icons.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/bloxwap/icons/ui-icons.yml?branch=main&amp;label=CI&amp;style=flat-square"></a>
  <a href="https://bundlejs.com/?q=@bloxwap/icons"><img alt="Bundle size" src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fdeno.bundlejs.com%2F%3Fq%3D%40bloxwap%2Ficons&amp;query=%24.size.compressedSize&amp;label=minzipped+size&amp;style=flat-square&amp;color=blue"></a>
  <a href="https://github.com/bloxwap/icons/blob/main/packages/icons/LICENSE"><img alt="License" src="https://img.shields.io/npm/l/@bloxwap/icons?style=flat-square&amp;color=blue"></a>
</p>

## Features

- **One versioned catalog.** Curated interface and Pro chart artwork for Bloxwap's web apps, native app, and HIG share the same geometry; Lucide is an attributed source for interface artwork and the Pro chart collection retains the chart library's custom SVG geometry, with neither source as a runtime dependency.
- **React.** Native SVG elements with ordinary SVG props, configurable size, color, and stroke width, plus tree-shakeable barrel and per-icon entries.
- **React Native.** One `expo-image` view with an inline SVG source, without an icon font, network artwork requests, or a `react-native-svg` tree.
- **Other renderers.** Framework-independent types, SVG serialization, per-icon definitions, raw SVG files, and build-time manifest metadata share the same catalog.
- **Accessible by default.** Icons are decorative unless given an accessible name; web and native renderers expose the appropriate labeling props.
- **Separate image assets.** Token images, exchange logos, and brand artwork belong to their existing asset catalogs rather than `@bloxwap/icons`.

## Installation

```sh
npm install @bloxwap/icons
```

The package is ESM-only with `sideEffects: false`. Web icons require React `>=19 <20`. Native icons require React Native `>=0.81 <1` and the version of `expo-image` (`>=3 <4 || >=55 <59`) supported by the app's Expo SDK:

```sh
npx expo install expo-image
```

## Release status

`@bloxwap/icons@0.1.3` is published on npm as a pre-1.0 release; breaking changes may ship in minor versions until `1.0.0`.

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

Web barrel imports from `@bloxwap/icons/react` are supported by bundlers with tree shaking. Explicit per-icon entries (`@bloxwap/icons/react/<name>`) also work with bundlers that do not tree-shake.

### React Native

```tsx
import {Check as NativeCheck} from '@bloxwap/icons/native/check';

<NativeCheck size={20} color="#00c853" accessibilityLabel="Confirmed" />;
```

Prefer per-icon native imports so Metro does not load the whole catalog.

Native icons use one `expo-image` view with an inline SVG source; they do not create a `react-native-svg` tree, fetch artwork, or require an icon font. Geometry and stroke width are encoded in the SVG. Monochrome icons use native tint so colors match the host's React Native color space, including Display P3 on iOS. Expo rasterizes tinted SVGs at the view size on iOS; the catalog and sources remain vector. Each imported definition keeps one default source in a weak cache; customized paint shares a bounded 256-entry LRU cache. Theme and ordinary size changes reuse the default SVG source; `absoluteStrokeWidth` adjusts the source stroke for the requested dimensions. Explicit two-color fills use SVG paint in sRGB instead. Animation and layout belong on the host view. Changing `size` requests a new rendered size; transform scaling may scale a cached bitmap. One image view is a structural simplification, not a guarantee of faster rendering on every device.

### Pro chart icons

Chart components use a `Pro` prefix and `pro-` filenames to preserve the chart artwork separately from similarly named Lucide icons:

```tsx
import {ProFib} from '@bloxwap/icons/react/pro-fib';
import {ProTrendline} from '@bloxwap/icons/native/pro-trendline';

<ProFib size={24} />
<ProTrendline size={24} color="#00ff3f" />
```

Their default stroke width is 1.5; ordinary interface icons default to 2. Explicit `strokeWidth` overrides work on both platforms and in `toSvg`. `ProStar` and `ProIcon` share the chart library's identical geometry and component. Chart attribution is included in [`LICENSE`](https://github.com/bloxwap/icons/blob/main/packages/icons/LICENSE) and [`NOTICE`](https://github.com/bloxwap/icons/blob/main/packages/icons/NOTICE).

### SVG and other renderers

```ts
import {toSvg} from '@bloxwap/icons';
import {Check} from '@bloxwap/icons/definitions/check';

const svg = toSvg(Check, {color: 'currentColor', strokeWidth: 2});
```

The root entry contains framework-independent types and SVG serialization. Raw SVGs are available from `@bloxwap/icons/svg/<name>.svg`, definitions from `@bloxwap/icons/definitions/<name>` support other renderers, build-time catalog metadata is exported from `@bloxwap/icons/manifest`, and the audited consumer inventory is exported from `@bloxwap/icons/usage`. Import individual icons; there is deliberately no global runtime icon-name registry.

### Accessibility

Icons are decorative by default. Name the containing button or control. For an independent meaningful icon, use `aria-label` on web or `accessibilityLabel` on native.

## Consumer collections

`usage.json` (exported as `@bloxwap/icons/usage`) records the Bloxwap monorepo imports and content metadata alongside all 137 SVGs in the Pro chart library, with source paths, revisions, and chart SVG checksums. The docs gallery uses that allowlist; older package exports are retained for consumer compatibility.

To refresh the snapshot from a checkout of the [source repository](https://github.com/bloxwap/icons), run from the repository root:

```sh
node scripts/sync-consumer-icons.mjs ../monorepo ../chart-ts
pnpm --filter @bloxwap/icons build
pnpm --filter @bloxwap/icons check
pnpm --filter @bloxwap/icons test
```

The scanner includes value imports, MDX metadata and imports, and the shared plain DOM icon adapter. It excludes tests, generated documentation, dependencies, and build output. Review the resulting catalog and usage diff before release.

## Maintaining the catalog

In a checkout of the [source repository](https://github.com/bloxwap/icons), `packages/icons/catalog.json` is the reviewed source of truth. Add only icons used by a consumer. From `packages/icons`, `pnpm generate` optimizes it and emits identical geometry for every platform. `pnpm build`, `pnpm check`, and `pnpm test` verify generated output, types, accessibility, rendering parity, package boundaries, and bundle cost. The original licenses in [`LICENSE`](https://github.com/bloxwap/icons/blob/main/packages/icons/LICENSE) and [`NOTICE`](https://github.com/bloxwap/icons/blob/main/packages/icons/NOTICE) must accompany redistributed artwork.

## Documentation

Browse the [interactive icon gallery](https://bloxwap.github.io/icons/) and read the [documentation](https://bloxwap.github.io/icons/docs/) for searchable previews, installation, React and React Native guides, accessibility, and SVG downloads.

Source code, release workflows, and the separate asset server live in the [`bloxwap/icons` repository](https://github.com/bloxwap/icons).

## License

`@bloxwap/icons` is licensed under [ISC AND MIT](https://github.com/bloxwap/icons/blob/main/packages/icons/LICENSE), with artwork attribution in [NOTICE](https://github.com/bloxwap/icons/blob/main/packages/icons/NOTICE) (Lucide ISC, Feather MIT, `chart-ts` MIT, and Bloxwap ISC).
