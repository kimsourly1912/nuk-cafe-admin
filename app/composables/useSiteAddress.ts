/**
 * A page's public address, for what leaves the app (a printed QR code, a shared link's preview): on
 * the site's address from the runtime config (`NUXT_PUBLIC_SITE_URL`), never the address bar, which
 * can show another origin. `undefined` where none is set (a local machine).
 *
 * @example
 * const siteAddress = useSiteAddress()
 * siteAddress('/c/nuk') // 'https://angder.app/c/nuk'
 */
export function useSiteAddress(): (path: string) => string | undefined {
  const siteUrl = useRuntimeConfig().public.siteUrl as string | undefined
  return path => (siteUrl ? `${siteUrl.replace(/\/+$/, '')}${path}` : undefined)
}
