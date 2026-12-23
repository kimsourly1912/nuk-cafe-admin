import photoWaiter from './photo-waiter.js?raw'

/** A 1 × 1 transparent picture: what a photo that waits shows over its placeholder. */
export const BLANK_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='

declare global {
  interface Window {
    /** Set by `PHOTO_WAITER_SCRIPT`. */
    askPhotoWhenNear?: (photo: HTMLImageElement) => void
  }
}

/**
 * Asks for the photos that wait (`<MenuItemImage later>`, D314), from the end of a server-rendered
 * page's HTML: someone who scrolls before the app runs gets photos too. A photo is asked for by
 * setting its `<source>`'s `media` to `all`; Vue's never changes, so it never writes over that.
 *
 * - Until the page has loaded, only photos on the screen: the line is for the first screen and the app.
 * - Then also those about a screen away, so slow scrolling meets loaded photos.
 * - Never one that a fast scroll passes in under 150 ms (a category's jump).
 *
 * A file inlined as text, not a function turned into text: the server's build replaces `document`.
 */
export const PHOTO_WAITER_SCRIPT = photoWaiter

/** For a waiting photo rendered in the browser. Without the page's script it's asked for at once. */
export function askWhenNear(photo: HTMLImageElement) {
  if (window.askPhotoWhenNear) window.askPhotoWhenNear(photo)
  else photo.previousElementSibling?.setAttribute('media', 'all')
}

/** Resolves when every image on the screen now has loaded or failed. */
export async function photosOnScreen() {
  const loading = [...document.images].filter((image) => {
    if (image.complete) return false
    const box = image.getBoundingClientRect()
    return box.width > 0 && box.bottom > 0 && box.top < window.innerHeight && box.right > 0 && box.left < window.innerWidth
  })
  await Promise.all(loading.map(image => new Promise<void>((resolve) => {
    image.addEventListener('load', () => resolve(), { once: true })
    image.addEventListener('error', () => resolve(), { once: true })
  })))
}
