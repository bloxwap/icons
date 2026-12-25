# Shared UI icons

`@bloxwap/icons` (currently `0.1.4` on `main`) owns the reviewed interface and
Pro chart icon catalogs. The catalog uses a 24-unit grid. Interface icons default
to a stroke width of two; Pro chart icons retain a 1.5-unit stroke.
`packages/icons/usage.json` (exported as `@bloxwap/icons/usage`) records the
consumer inventory used by the documentation gallery. Geometry is curated from
the audited Lucide artwork, with its ISC/MIT attribution retained; Lucide is not
a runtime dependency of the package.

```tsx
// Web: a native SVG element, with ordinary SVG props and a React 19 ref.
import {Search} from '@bloxwap/icons/react/search';
<Search size={20} aria-label="Search" />

// React Native: one expo-image view, with numeric size and native image props.
import {Search as NativeSearch} from '@bloxwap/icons/native/search';
<NativeSearch size={20} color="#00c853" accessibilityLabel="Search" />
```

Both renderers are decorative by default. Usually put the accessible name on
the containing button. Use individual native imports so Metro never loads the
whole catalog. Web barrel imports also tree-shake. Framework-independent SVG
definitions and raw SVG files are exported for other renderers.

## Consumer migration status

`@bloxwap/icons` is merged on `main` (current release `0.1.4`) and the
documentation site is live at `https://bloxwap.github.io/icons/` via
`.github/workflows/icons.yml`. Consumers should install `@bloxwap/icons@^0.1.4`
from npm rather than the pre-publication `0.1.0` tarballs so they receive the
`0.1.1` Android base64 SVG decoding fix, `0.1.2` build and bundle optimizations,
`0.1.3` security and dependency updates, and `0.1.4` fuzz/input hardening and
bundle/package size reductions.

The monorepo migration covers owned web and mobile imports, documentation icon
metadata, shared UI packages, and the 28-icon plain DOM adapter. Its
`check:icons` command rejects new Lucide source imports and native barrel imports.
HIG's web SVGs and native view-drawn symbols use the same library, including
selection, navigation, status, trade, swap, wallet, and table-sort glyphs.
Token logos, brand art, charts, and functional QR codes retain their own renderers.

Mobile consumers must rebuild their development client and production binary with
an SDK-compatible `expo-image` module (`>=3 <4 || >=55 <59`; the native
verification fixture uses `~58.0.19`), because JavaScript-only updates cannot add
a missing native module.

## Historical 0.1.0 rollout log

1. Prepared the initial package on `feat/shared-ui-icons` alongside matching
   consumer branches in `../worktrees/icons-monorepo` and `../worktrees/icons-hig`
   using local `vendor/bloxwap-icons-0.1.0.tgz` tarballs (Bun 1.4.4 for monorepo
   lockfiles; npm 11.6.1 for HIG).
2. Published `@bloxwap/icons@0.1.0` publicly on 2026-11-17, then shipped `0.1.1`
   (Android base64 SVG decoding), `0.1.2` (build and bundle optimizations),
   `0.1.3` (security and dependency updates), and `0.1.4` (fuzz/input hardening
   and bundle/package size reductions).
3. Merged the package and GitHub Pages documentation workflow onto `main`.
4. Coordinated consumer rollout order: replace any remaining local archive
   dependencies with `^0.1.4`, release HIG's migration, upgrade the monorepo's
   HIG dependency, and rebuild the mobile binary with `expo-image`. The consumer
   Next.js build gate noted in [verification](evidence/verification.md) applied to
   the initial 2026-11-16 rollout snapshot.

## Native rendering tradeoffs

Native icons encode the shared SVG geometry in an inline image source. A
weak cache preserves each imported icon's default source; a separate 256-entry
LRU cache bounds customized paint. Monochrome icons use native tint to respect
React Native's host color space, including Display P3 on iOS. Expo rasterizes
tinted SVGs at the view size on iOS; changing `size` requests a new rendered size,
while transform scaling may scale the cached bitmap. Explicit two-color fills
use SVG paint in sRGB. Animate the host view for opacity, rotation, and movement.

The one-view structure removes per-path React Native views. The measured bundle
cost excludes peer libraries, and no device frame-time or memory improvement is
claimed. Profile release builds on representative iOS and Android hardware
before choosing a native renderer based on timing alone.
