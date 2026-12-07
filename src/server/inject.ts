// The compiled stylesheet is injected when served (SPEC §2): a <link> at the start of <head>, after the doctype.
import { stylesheetHref } from "../shared/contract.ts"

export const injectStylesheet = (html: string, version: number): string => {
  const link = `<link rel="stylesheet" href="${stylesheetHref(version)}">`
  const head = html.match(/<head(\s[^>]*)?>/i)
  if (head?.index !== undefined) {
    const at = head.index + head[0].length
    return html.slice(0, at) + link + html.slice(at)
  }
  const tag = html.match(/<html(\s[^>]*)?>/i)
  if (tag?.index !== undefined) {
    const at = tag.index + tag[0].length
    return `${html.slice(0, at)}<head>${link}</head>${html.slice(at)}`
  }
  const doctype = html.match(/^\s*<!doctype[^>]*>/i)
  const at = doctype ? doctype[0].length : 0
  return `${html.slice(0, at)}<head>${link}</head>${html.slice(at)}`
}
