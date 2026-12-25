/**
 * The address a cafe's menu page is rendered and cached under (D122, D321): `/c/<slug>` alone. The
 * page reads its query (`item`, `promo`, `src`, `explore`) in the browser, so one render serves
 * every link to that menu. `undefined` for any other path.
 */
export function menuPageAddress(path: string): string | undefined {
  const slug = /^\/c\/([^/?#]+)\/?(?:[?#]|$)/.exec(path)?.[1]
  return slug ? `/c/${slug}` : undefined
}
