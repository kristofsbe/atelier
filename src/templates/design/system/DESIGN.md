# DESIGN.md

> **Neutral starter.** Nothing here comes from a reference yet. Queued systems have their own edition folders. See `guide` topic `design-system`.

## Feels
Plain, calm and readable: black ink on near-white, one sans-serif, lots of room.

## Rules
1. Headings are at least 3× body size (`text-display` 72 px vs `text-base` 16 px).
2. At most 2 uses of `primary` fill per screen; everything else is ink on ground.
3. Body text stays between 45 and 75 characters per line (`max-w-xl`).
4. Sections are at least 64 px apart (`py-16`); lines between them are 1 px `border-border`, never darker.
5. Corners: 8 px (`rounded-md`) for controls, 18 px (`rounded-2xl`) for images and large cards.

## Values
| Role | theme.css | Value |
|---|---|---|
| ground | `--background` | `oklch(0.99 0 0)` |
| ink | `--foreground` | `oklch(0.17 0 0)` |
| quiet ink | `--muted-foreground` | `oklch(0.5 0 0)` |
| surface | `--card`, `--muted` | `oklch(1 0 0)`, `oklch(0.96 0 0)` |
| accent | `--primary` | `oklch(0.21 0 0)` (no colour accent yet) |
| line | `--border` | `oklch(0.91 0 0)` |
| display | `--font-display` | System sans 600 |
| body | `--font-sans` | System sans 400 / 500 |
| type scale | `--text-display` · `h1` · `h2` · `h3` · `lead` · base | 72 · 48 · 32 · 22 · 20 · 16 px |
| radius | `--radius` | 10 px |
| page width | `--container-page` | 1152 px |

## Motion
Use `--motion-feedback` (160 ms) for a link underline and `--motion-enter` (320 ms) for a list entry. Both use `--ease-settle`, a fast start and gentle landing defined by `cubic-bezier(0.2, 0, 0, 1)`. The underline grows from its left edge and the entering row rises 8 px without shifting nearby content. For reduced motion, show the final state immediately. Play the examples together under Motion in the specimen.

## Avoid
- Grey placeholder boxes where an image or real copy belongs.
- More than one display weight on a page.
- Centred body text longer than 2 lines.

## Swaps
None yet. When a reference uses a licensed font, note it here as `Licensed → open alternative`.

## Sources
None yet. List which reference shaped which choice. Never copy a source's logo, text or photos.
