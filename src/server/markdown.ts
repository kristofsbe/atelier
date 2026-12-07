// Markdown is untrusted (SPEC §3): converted on the server with raw HTML disabled, served as a script-less page.
import { Marked } from "marked"

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const marked = new Marked({
  gfm: true,
  async: false,
  renderer: {
    // Raw HTML in markdown is shown as text, never as HTML.
    html: ({ text }) => escapeHtml(text),
  },
})

const STYLE = `body{margin:0;padding:32px 40px;font:15px/1.6 ui-sans-serif,system-ui,-apple-system,sans-serif;color:#1d1d1f;background:#fff}
h1,h2,h3{line-height:1.25;margin:1.4em 0 .5em}h1{font-size:26px;margin-top:0}h2{font-size:19px}h3{font-size:16px}
code,pre{font:13px/1.5 ui-monospace,Menlo,monospace;background:#f4f4f5;border-radius:4px}code{padding:1px 4px}pre{padding:12px;overflow:auto}
table{border-collapse:collapse}td,th{border:1px solid #e4e4e7;padding:4px 8px;text-align:left}a{color:#2563eb}
blockquote{margin:0;padding-left:12px;border-left:3px solid #e4e4e7;color:#52525b}img{max-width:100%}`

export const renderMarkdownPage = (source: string, title: string, plainText = false): string => {
  const body = plainText
    ? `<pre style="white-space:pre-wrap;background:none">${escapeHtml(source)}</pre>`
    : (marked.parse(source) as string)
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`
}
