/** The app's own picture, for a page without one of its own. */
const APP_PICTURE = '/pwa/icon-512.png'

/**
 * JPEG and PNG only: no official page says Facebook and Telegram show a WebP `og:image`, and people
 * report that they often don't.
 */
const SHOWN_EVERYWHERE = /\.(?:jpe?g|png)$/i

export const sharePicture = (url: string | null | undefined) => (url && SHOWN_EVERYWHERE.test(url) ? url : APP_PICTURE)

interface SharePreview {
  title: string
  description: string
  /** The page's address on the site, without a query: every shared variant is the same page. */
  address: string
  /** A public picture's path (`/media/…`); the app's own when there is none, or it's a WebP. */
  picture?: string | null
}

/**
 * What Facebook, Telegram and others show for a link to this page. They read only the HTML the server
 * sends, so call it on a server-rendered page, with data the server already has.
 */
export function useSharePreview(preview: () => SharePreview) {
  const siteAddress = useSiteAddress()
  useSeoMeta({
    description: () => preview().description,
    ogType: 'website',
    ogTitle: () => preview().title,
    ogDescription: () => preview().description,
    ogUrl: () => siteAddress(preview().address),
    ogImage: () => siteAddress(sharePicture(preview().picture)),
    twitterCard: 'summary',
  })
}
