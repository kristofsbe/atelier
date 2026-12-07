// Fixture frames for the S2 spike. Each one carries a <script> that must never run.
const scriptProbe = `<script>document.title = "SCRIPT RAN"; document.documentElement.dataset.scriptRan = "yes"</script>`

const head = (title: string, size: string) => `<!doctype html><html><head>
<meta charset="utf-8"><meta name="atelier:size" content="${size}"><title>${title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Fraunces:wght@400;700&family=Inter:wght@400;600&display=swap" rel="stylesheet">
<style>
  body { margin: 0; font-family: Inter, sans-serif; color: #1b1b1b; background: #f6f3ee; }
  section { padding: 64px 96px; border-bottom: 1px solid #0001; }
  h1, h2 { font-family: Fraunces, serif; margin: 0 0 16px; }
  h1 { font-size: 96px; } h2 { font-size: 48px; }
  .btn { display: inline-block; padding: 12px 20px; background: #1b1b1b; color: #fff; border-radius: 8px; text-decoration: none; transition: transform .2s, background .2s; }
  .btn:hover { background: #e4572e; transform: translateY(-2px); }
  .dot { width: 120px; height: 120px; border-radius: 50%; background: radial-gradient(#e4572e 30%, transparent 31%) 0 0/12px 12px; animation: spin 6s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg) } }
  .card { background: #fff; border-radius: 12px; padding: 24px; box-shadow: 0 1px 3px #0002; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; }
</style>${scriptProbe}</head>`

const homeFrame = `${head("Home (opus)", "1440x900")}<body>
<section data-name="hero" style="min-height:700px;display:grid;align-content:center;gap:24px">
  <div class="dot" data-name="headshot-dots"></div>
  <h1 data-name="hero-title">Kristof</h1>
  <p style="font-size:24px;max-width:640px">Designer and developer. This frame is about 2,400 px tall; it should show at full height with no inner scrolling.</p>
  <p><a class="btn" data-name="cta" href="https://example.com">Hover me, click me (must not navigate)</a></p>
  <form action="https://example.com"><input id="email" placeholder="Click: must not focus" style="padding:10px;font-size:16px"></form>
</section>
<section data-name="work"><h2>Work</h2><div class="grid">
  <div class="card" data-name="card-1"><h3>Project one</h3><p>Lorem ipsum dolor sit amet.</p></div>
  <div class="card" data-name="card-2"><h3>Project two</h3><p>Lorem ipsum dolor sit amet.</p></div>
  <div class="card" data-name="card-3"><h3>Project three</h3><p>Lorem ipsum dolor sit amet.</p></div>
</div></section>
<section data-name="about" style="min-height:500px"><h2>About</h2><p>Long section to make the page tall.</p></section>
<section data-name="footer" style="min-height:300px;background:#1b1b1b;color:#fff"><h2>Footer</h2></section>
</body></html>`

const phoneFrame = `${head("Home phone (gemini)", "402x874")}<body>
<section data-name="hero" style="padding:32px 24px;min-height:100vh">
  <h1 style="font-size:48px">Kristof</h1>
  <p>This section uses <code>min-height: 100vh</code> on purpose. It should be flagged "uses vh?".</p>
  <a class="btn" href="https://example.com">Link</a>
</section>
<section data-name="more" style="padding:32px 24px"><h2 style="font-size:32px">More</h2><p>Below the fold.</p></section>
</body></html>`

export const growFrame = (n: number) => `${head(`Growing (sol) - ${n} sections`, "1440x900")}<body>
${Array.from({ length: n }, (_, i) => `<section data-name="section-${i + 1}" style="min-height:300px;background:hsl(${i * 50} 60% 92%)"><h2>Section ${i + 1} of ${n}</h2><p>This frame is rewritten every 4 s (atomic temp file + rename). It should swap without flicker and resize to fit.</p></section>`).join("\n")}
</body></html>`

export const frames: Record<string, string> = {
  "opus.html": homeFrame,
  "gemini.html": phoneFrame,
  "sol.html": growFrame(1),
}
