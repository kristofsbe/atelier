# S3: Tailwind outside the repo (2026-12-07)

**Result: PASS.** Confirms SPEC §6 and V-20.

Script: `spikes/s3-tailwind/compile.ts` (run with `node spikes/s3-tailwind/compile.ts`). It creates a fixture `design/` in a fresh temp folder (`/private/var/folders/…/atelier-s3-*`, no `node_modules` anywhere above it), compiles `system/theme.css` with `@tailwindcss/node` `compile()` + a `customCssResolver`, scans `design/**/*.html` with the oxide `Scanner`, and checks the output. It ran 3 times, all passing.

Versions: tailwindcss / @tailwindcss/node / @tailwindcss/oxide 4.3.5, basecoat-css 1.4.1, Node 26.14.0.

## Checks (all PASS)
| Check | Result |
|---|---|
| Compile **without** the resolver fails | `Can't resolve 'tailwindcss' in '…/design/system'` (as Gemini found) |
| Google Fonts `@import url()` comes first | Yes, the first rule after Tailwind's `/*! tailwindcss … */` licence comment (valid CSS) |
| Basecoat classes | `.btn`, `.card`, `.badge` present |
| shadcn variables through utilities | `.bg-primary`, `.text-primary-foreground` present |
| Custom theme utilities from `@theme` | `.text-brand` (`--color-brand`), `.font-display` present |
| `@layer components` custom classes | `.hero-lockup` present |
| Relative `@import "./extra.css"` from `design/system/` | Resolved (default resolution, resolver returns `undefined`) |
| Arbitrary values | `min-h-[900px]` present |
| Incremental: new class in HTML → `scanFiles` → `build` | `tracking-[0.3em]` picked up |
| Theme change → new `compile()` | New `--color-brand` value in output |
| Broken theme | Throws a readable message: ``Cannot apply unknown utility class `not-a-real-utility` `` (good for the red banner) |

## Timings (ms, 3 runs)
| Step | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| Full, first compile in the process | 89.5 | 96.4 | 97.2 |
| Incremental (rescan 1 file + build) | 7.1 | 7.5 | 7.5 |
| Full again (theme change, warm process) | 35.6 | 39.4 | 44.0 |

The reviewers measured 65–75 ms full; the first compile here is a bit slower (~90–97 ms) because it includes the first load of Tailwind's and Basecoat's CSS. Warm full rebuilds are ~35–44 ms. Both are well inside the G2 budget of ~500 ms.

## Findings for M1
- **The resolver** (what the spike uses, from Atelier's own install via `createRequire`):
  - `tailwindcss` → `tailwindcss/index.css`
  - `tailwindcss/<x>` → `tailwindcss/<x>.css`
  - `basecoat-css` → its package entry (`dist/basecoat.css`)
  - anything else → `undefined` (default resolution from `design/system/`)
- **Realpath the design root.** On macOS `/var` is a symlink to `/private/var`, and the Scanner reports real paths. With a non-realpath base, relative paths came out as `../../../../private/var/…`. The project root must be `realpath`ed once at start (this matches SPEC §8's realpath containment anyway).
- **Output size:** ~353 KB uncompressed, mostly Basecoat's component CSS. It's one cached file per stylesheet version, shared by all frames, so it's fine locally.
- **Basecoat uses no `vh` units** (grep of `dist/basecoat.css`: 0 matches), so it won't trigger false "uses vh?" flags.
- Basecoat sets its own `--font-mono: "Geist Mono", …` in the theme layer. Harmless, but `theme.css` may want to override it.
