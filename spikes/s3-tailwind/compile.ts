// S3 spike: compile Tailwind v4 + Basecoat for a design/ folder that has no node_modules.
// Usage: node spikes/s3-tailwind/compile.ts
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { compile } from "@tailwindcss/node"
import { Scanner } from "@tailwindcss/oxide"

const require = createRequire(import.meta.url)

// Resolve bare `tailwindcss` / `basecoat-css` imports from Atelier's own install.
const resolver = async (id: string, _base: string): Promise<string | undefined> => {
  if (id === "tailwindcss") return require.resolve("tailwindcss/index.css")
  if (id.startsWith("tailwindcss/")) return require.resolve(id.endsWith(".css") ? id : `${id}.css`)
  if (id === "basecoat-css") return require.resolve("basecoat-css")
  return undefined // relative imports: default resolution from design/system/
}

const theme = `@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap");
@import "tailwindcss";
@import "basecoat-css";
@import "./extra.css";
@theme {
  --font-sans: "Inter", ui-sans-serif, system-ui, sans-serif;
  --font-display: var(--font-sans);
  --color-brand: oklch(0.62 0.19 35);
}
:root { --primary: oklch(0.2 0 0); --primary-foreground: oklch(0.98 0 0); }
@layer components {
  .hero-lockup { display: grid; gap: 1rem; }
}
`
const extra = `.from-relative-import { color: red; }\n`
const page = (extraClass: string) => `<!doctype html><html><head>
<meta name="atelier:size" content="1440x900"><title>Home</title></head>
<body class="bg-background text-foreground font-sans">
<section data-name="hero" class="hero-lockup min-h-[900px] p-12">
  <h1 class="font-display text-6xl text-brand">Kristof</h1>
  <button class="btn">Contact</button>
  <div class="card"><span class="badge">New</span></div>
  <p class="bg-primary text-primary-foreground ${extraClass}">x</p>
</section></body></html>`

// realpath: on macOS /var is a symlink to /private/var and the scanner reports real paths
const tmp = await realpath(await mkdtemp(path.join(tmpdir(), "atelier-s3-")))
const design = path.join(tmp, "design")
const system = path.join(design, "system")
const board = path.join(design, "boards", "01-home")
await mkdir(system, { recursive: true })
await mkdir(board, { recursive: true })
await writeFile(path.join(system, "theme.css"), theme)
await writeFile(path.join(system, "extra.css"), extra)
await writeFile(path.join(board, "opus.html"), page(""))
console.log("fixture:", design)
const DEBUG = process.env.S3_DEBUG === "1"

const check = (label: string, ok: boolean) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`)
  if (!ok) process.exitCode = 1
}

// 1. Without the resolver it should fail (no node_modules in the fixture).
try {
  await compile(theme, { base: system, onDependency: () => {} })
  check("compile without resolver fails outside the repo", false)
} catch (e) {
  check(`compile without resolver fails outside the repo (${String((e as Error).message).split("\n")[0]})`, true)
}

// 2. Full compile with the resolver.
const times: Record<string, number> = {}
let t = performance.now()
const compiler = await compile(await readFile(path.join(system, "theme.css"), "utf8"), {
  base: system,
  onDependency: () => {},
  customCssResolver: resolver,
})
const scanner = new Scanner({ sources: [{ base: design, pattern: "**/*.html", negated: false }] })
const candidates = new Set(scanner.scan())
let css = compiler.build([...candidates])
times.full = performance.now() - t
console.log("scanned files:", scanner.files.map((f) => path.relative(design, f)))

if (DEBUG) console.log(css.slice(0, 400))
check("first rule (after the licence comment) is the Google Fonts @import", css.replace(/^\s*\/\*[\s\S]*?\*\/\s*/, "").startsWith('@import url("https://fonts.googleapis.com'))
for (const sel of [".btn", ".card", ".badge", ".bg-primary", ".text-primary-foreground", ".text-brand", ".font-display", ".hero-lockup", ".from-relative-import", "min-h-\\[900px\\]"]) {
  check(`output contains ${sel}`, css.includes(sel))
}

// 3. Incremental: add a new class to the HTML, rescan that file, rebuild.
await writeFile(path.join(board, "opus.html"), page("tracking-[0.3em]"))
t = performance.now()
for (const c of scanner.scanFiles([{ file: path.join(board, "opus.html"), extension: "html" }])) candidates.add(c)
css = compiler.build([...candidates])
times.incremental = performance.now() - t
check("incremental build picks up tracking-[0.3em]", css.includes("tracking-\\[0\\.3em\\]"))

// 4. Full rebuild again (theme change path), warm process.
t = performance.now()
const compiler2 = await compile(theme.replace("oklch(0.62 0.19 35)", "oklch(0.5 0.2 250)"), { base: system, onDependency: () => {}, customCssResolver: resolver })
css = compiler2.build([...candidates])
times.fullWarm = performance.now() - t
check("theme change updates --color-brand", css.includes("oklch(0.5 0.2 250)"))

// 5. Broken theme surfaces an error (for the red banner).
try {
  await compile(`@import "tailwindcss";\n@theme { --x: ; } .a { @apply not-a-real-utility; }`, { base: system, onDependency: () => {}, customCssResolver: resolver }).then((c) => c.build(["a"]))
  check("broken theme throws a readable error", false)
} catch (e) {
  check(`broken theme throws a readable error: "${String((e as Error).message).split("\n")[0]}"`, true)
}

console.log("timings (ms):", Object.fromEntries(Object.entries(times).map(([k, v]) => [k, Math.round(v * 10) / 10])))
console.log("css size:", css.length, "bytes")
await rm(tmp, { recursive: true, force: true })
