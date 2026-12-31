/**
 * The address a page that is the same for every visitor is rendered and cached under: a cafe's menu,
 * `/c/<slug>` (D122, D321), and the platform's `/`, `/terms` and `/privacy`. Their query is never
 * rendered (the menu reads its `item`, `promo`, `src` and `explore` in the browser), so one render
 * serves every link to them. `undefined` for any other path.
 */
export function sharedPageAddress(path: string): string | undefined {
  if (/^\/(?:[?#]|$)/.test(path)) return '/'
  return /^(\/terms|\/privacy|\/c\/[^/?#]+)\/?(?:[?#]|$)/.exec(path)?.[1]
}
