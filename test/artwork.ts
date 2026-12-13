// Original, scriptless design files used by the local workflow test and README screenshots.
const alpine = `<svg viewBox="0 0 720 410" xmlns="http://www.w3.org/2000/svg" aria-label="Alpine lake at dusk">
<rect width="720" height="410" fill="#ffb982"/><circle cx="502" cy="142" r="79" fill="#fff1bc"/>
<path fill="#ed7456" d="M0 250 140 125 205 149 288 98 396 170 443 148 575 210 720 104V410H0"/>
<path fill="#bc4f3d" d="M0 160 60 128 175 190 220 157 320 223 452 194 595 247 720 158V410H0"/>
<path fill="#3c685f" d="M0 253 170 229 263 267 327 252 489 276 720 197V410H0"/>
<path fill="#edc895" d="M0 285H720V410H0"/><path fill="#fbf4cc" d="M471 290h75l-25 5 64 6-84 6 54 7-125 9 44-12-52-5 80-5-69-5z"/>
<path fill="#173f39" d="M0 202 130 271 136 302 336 332 270 344 530 410H0M720 165 660 268 568 318 720 302"/>
${Array.from({ length: 34 }, (_, i) => `<path fill="#152f2a" transform="translate(${i < 19 ? i * 14 : 720 - (i - 19) * 9},${i < 19 ? 248 + i * 6 : 248 + (i - 19) * 5}) scale(${((i % 5) + 1) * 0.15 + 0.3})" d="M0 30V0H-24L-10-25H-22L-7-60H-13L0-100 13-60H7L22-25H10L24 0H2V30Z"/>`).join("")}
<path fill="#152f2a" d="M0 235 214 340 333 379 453 410H0M720 236 665 292 602 320 720 327"/>
</svg>`
export const reference = alpine
const page = (
  title: string,
  body: string,
  css = "",
  system = false,
) => `<!doctype html><html lang="en"><head><title>${title}</title><meta name="atelier:size" content="900x910">${system ? '<link rel="stylesheet" href="./theme.css">' : ""}<style>
*{box-sizing:border-box}body{margin:0;font:22px Arial,sans-serif}nav,footer{display:flex;align-items:center;justify-content:space-between}svg{display:block;width:100%}button{font:inherit;border:0}h1,h2,p{margin:0}${css}</style></head><body>${body}</body></html>`

const heading = '<h1 data-name="masthead">Fieldwork<span>.</span></h1>'
const art = `<div data-name="lake">${alpine}</div>`
// Chrome varies the antialiasing of the 189px Georgia heading across identical captures.
// Keep the fixture at 160px so the round test can compare the full PNG byte for byte.
export const editorial = page(
  "The trail journal",
  `<nav><b>● &nbsp; WALKING JOURNAL</b><span>INDEX &nbsp; &nbsp; ABOUT &nbsp; &nbsp; ☰</span></nav>${heading}<section>${art}<footer><h2>Into the Dolomites</h2><i>01 / 06 &nbsp; ↗</i></footer><p>Three days on foot, from forest to ridge.</p></section>`,
  `
body{background:#fffaed;color:#173c30;padding:36px 44px}nav{font:bold 17px monospace;letter-spacing:1px;border-bottom:2px solid;padding-bottom:24px}h1{font:normal 160px/1.1 Georgia,serif;letter-spacing:-12px;margin:6px -6px 26px}h1 span{color:#dc593e}footer{margin:27px 0 8px}h2{font:normal 48px Georgia,serif;letter-spacing:-2px}p{font-size:23px}`,
)
const map = `<svg viewBox="0 0 810 400" xmlns="http://www.w3.org/2000/svg">
<rect width="810" height="400" fill="#c3e8fa"/><circle cx="600" cy="128" r="96" fill="#ff753f"/>
<path fill="#91bcec" d="M0 270 162 122 345 272 480 126 662 213 810 101V400H0"/>
<path fill="#3259be" d="M0 382 278 46 461 268 565 203 810 344V400H0"/>
<path fill="#fffceb" d="m140 213 138-167 103 124-89-51 9 51-45-39z"/>
<path fill="#102968" d="M0 221Q224 292 348 356 523 245 810 200V400H0"/>
<path stroke="#bfe15b" stroke-dasharray="12 8" stroke-width="5" fill="none" d="M81 297q277 113 340 46t265-62"/><circle cx="81" cy="297" r="11" fill="#bfe15b"/><circle cx="686" cy="281" r="11" fill="#bfe15b"/></svg>`
const button = '<button data-name="route">Explore route &nbsp; ↗</button>'
export const graphic = page(
  "Pocket trail guide",
  `<nav><b>◩ FIELDWORK</b><span>All hikes &nbsp; &nbsp; Saved &nbsp; &nbsp; ☰</span></nav><h1>Take the<br>long way.</h1><section data-name="map">${map}</section><footer><div><b>Alta Via 1</b><p>32 km &nbsp; / &nbsp; 3 days &nbsp; / &nbsp; Moderate</p></div>${button}</footer>`,
  `
body{padding:42px 45px;background:#102968;color:white}nav b{font-size:27px;letter-spacing:-1px}nav span{font-size:21px}h1{font:bold 120px/.84 Arial;letter-spacing:-8px;margin:48px 0 30px;color:#edffb9}section{border-radius:24px;overflow:hidden}footer{margin-top:32px}footer b{font-size:40px}p{font-size:21px;margin-top:8px}button{background:#cbf16a;color:#102968;font-weight:bold;border-radius:60px;padding:24px 36px}`,
)
export const combined = page(
  "Fieldwork · route detail",
  `<nav><b>TRAIL NOTES &nbsp; / &nbsp; 01</b><span>All walks &nbsp; &nbsp; About</span></nav>${heading}${art}<footer><h2>Alta Via 1</h2>${button}</footer><p>Dolomites &nbsp; · &nbsp; 32 km &nbsp; · &nbsp; 3 days</p>`,
  `
body{padding:40px;background:#fffaed;color:#143d34}h1{font:180px/1.2 Georgia,serif;letter-spacing:-11px}h1 span{color:#d55635}footer{margin-top:26px}h2{font:56px Georgia,serif}button{border-radius:50px;background:#d1ef84;color:inherit;padding:22px 35px;font-weight:bold}`,
)

export const edition = (revised: boolean) => ({
  "theme.css": `:root{--ink:#143d34;--paper:#fffaed;--accent:${revised ? "#ffbb7a" : "#d1ef84"};--step:8px;--display:Georgia,serif}
  body{background:var(--paper);color:var(--ink);padding:56px}h1{font:100px/1.16 var(--display);letter-spacing:-6px;padding:34px 0}h2{font:50px var(--display);padding:30px 0 8px}
  nav{font:bold 18px monospace;letter-spacing:2px;border-bottom:2px solid;padding-bottom:26px}
  button{border-radius:60px;background:var(--accent);color:var(--ink);padding:24px 36px;font-weight:bold}button:hover,.hover{background:var(--ink);color:var(--paper)}button:focus-visible,.focus{outline:4px solid;outline-offset:6px}button:disabled{opacity:.42}
  section{display:flex;align-items:center;justify-content:space-between;padding:24px 0;border-bottom:1px solid #143d3440}article{display:flex;gap:12px}article div{flex:1;padding:145px 22px 20px;border:1px solid #143d3440;border-radius:15px}`,
  "specimen.html": page(
    "Visual foundations",
    `<nav><b>FIELDWORK</b><span>01 / FOUNDATIONS</span></nav><h1 data-name="type">Alta Via 1</h1><section data-name="trail">Dolomites · 32 km · 3 days ${button}</section><article><div style="background:var(--ink);color:var(--paper)">Pine</div><div>Canvas</div><div data-name="accent" style="background:var(--accent)">${revised ? "Apricot" : "Meadow"}</div></article><h2>Type scale</h2><section>Georgia · Display, heading <b>100 / 50</b></section><section>Arial · Body, controls <b>22</b></section><h2>Spacing</h2><p>8 px base &nbsp; / &nbsp; 16 &nbsp; / &nbsp; 24 &nbsp; / &nbsp; 40 &nbsp; / &nbsp; 56</p>`,
    "",
    true,
  ),
  "components.html": page(
    "Route controls",
    `<nav><b>FIELDWORK</b><span>02 / COMPONENTS</span></nav><h1>Route action</h1>${["Default", "Hover", "Focus", "Disabled"].map((s) => `<section>${s}<button data-name="${s}" class="${s.toLowerCase()}" ${s === "Disabled" ? "disabled" : ""}>Explore route &nbsp; ↗</button></section>`).join("")}<h2>Usage</h2><p>One primary action per route. Keep distance and difficulty visible beside it.</p>`,
    "",
    true,
  ),
  "DESIGN.md": `# Fieldwork\n\n## How the picks shaped this system\n- boards/round-01/1A.html · masthead · Adapted. Keep the serif voice with --display at 100px to leave room for longer routes.\n- boards/round-01/1B.html · route · Kept. The prominent pill in components.html [data-name="Default"] makes the next step clear.\n- boards/round-02/2A.html · whole frame · Adapted. The trail summary in specimen.html [data-name="trail"] pairs distance with the action in less space.\n\n## Usage\nUse pine ink, canvas ground and ${revised ? "apricot" : "meadow"} for the primary action. Use Georgia 100/50 for headings and Arial 22 for reading. Space on an 8 px grid. Keep the focus outline visible and disable unavailable routes.`,
})
