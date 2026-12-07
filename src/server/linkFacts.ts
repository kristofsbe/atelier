// Runs inside the captured page (as a string, so the server needs no DOM types). Returns LinkFacts.
export const LINK_FACTS_SCRIPT = `(() => {
  const hex = (c) => {
    const m = c && c.match(/^rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)$/);
    if (!m) return c || "";
    if (m[4] !== undefined && Number(m[4]) === 0) return "";
    return "#" + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  };
  const add = (map, key, w) => { if (key) map.set(key, (map.get(key) || 0) + w); };
  const share = (map, n) => {
    const total = [...map.values()].reduce((a, b) => a + b, 0) || 1;
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, Math.round((v / total) * 1000) / 1000]);
  };
  const fonts = new Map(), fontSizes = new Map(), fontWeights = new Map(), colors = new Map();
  const vw = innerWidth, maxY = Math.min(document.documentElement.scrollHeight, 6000);
  const els = [...document.querySelectorAll("body *")].slice(0, 5000);
  for (const el of els) {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    const top = r.top + scrollY;
    if (r.width === 0 || r.height === 0 || top > maxY) continue;
    const bg = hex(cs.backgroundColor);
    if (bg) add(colors, bg, Math.min(r.width, vw) * Math.min(r.height, 2000) / 1000);
    let text = 0;
    for (const n of el.childNodes) if (n.nodeType === 3) text += n.textContent.trim().length;
    if (text === 0) continue;
    const family = cs.fontFamily.split(",")[0].replace(/["']/g, "").trim();
    add(fonts, family, text);
    if (!fontSizes.has(family)) { fontSizes.set(family, new Map()); fontWeights.set(family, new Map()); }
    add(fontSizes.get(family), cs.fontSize, text);
    add(fontWeights.get(family), cs.fontWeight, text);
    add(colors, hex(cs.color), text * 4);
  }
  const bodyBg = hex(getComputedStyle(document.body).backgroundColor) || hex(getComputedStyle(document.documentElement).backgroundColor) || "#ffffff";
  return {
    title: document.title || "",
    background: bodyBg,
    colors: share(colors, 8).map(([color, s]) => ({ color, share: s })),
    fonts: share(fonts, 5).map(([family, s]) => ({
      family, share: s,
      sizes: share(fontSizes.get(family), 6).map(([k]) => k),
      weights: share(fontWeights.get(family), 4).map(([k]) => k),
    })),
  };
})()`
