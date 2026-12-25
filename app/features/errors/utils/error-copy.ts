import errorPicture from '~/assets/illustrations/cafe-error.svg?no-inline'
import pausedPicture from '~/assets/illustrations/cafe-paused.svg?no-inline'
import shopPicture from '~/assets/illustrations/cafe-shop.svg?no-inline'
import notFoundPicture from '~/assets/illustrations/coffee-cup-not-found.svg?no-inline'
import type { ErrorKind } from './classify-error'

export interface ErrorCopy {
  /** The drawing's address (`app/assets/illustrations`), shown as an image. */
  illustration: string
  title: string
  /** The page's heading when it differs from the tab title. */
  heading?: string
  description: string
}

export interface ErrorCopyContext {
  /** In a cafe's admin or counter, not the customer site. */
  workspace: boolean
  cafeName: string
  /** The error's own message, for an error without a page of its own. */
  message: string
}

/** The words on each error page (English chrome). */
export function errorCopy(kind: ErrorKind, { workspace, cafeName, message }: ErrorCopyContext): ErrorCopy {
  switch (kind) {
    case 'cafe-not-found':
      return {
        illustration: shopPicture,
        title: 'Cafe not found',
        heading: 'This cafe doesn\'t exist',
        description: 'We couldn\'t find a cafe at this address. Check the link or scan the cafe\'s QR code again.',
      }
    case 'cafe-paused': {
      const who = cafeName || 'This cafe'
      return {
        illustration: pausedPicture,
        title: workspace ? 'This cafe is paused' : 'Ordering is paused',
        description: workspace
          ? `${who} is paused by the platform team, so it takes no new orders and nothing can be changed. Orders it already has can still be finished at the counter.`
          : `${who} isn't taking new orders at the moment. Please try again later.`,
      }
    }
    case 'page-not-found':
      return { illustration: notFoundPicture, title: 'Page not found', description: 'The page you\'re looking for doesn\'t exist or may have moved.' }
    case 'page-forbidden':
      return {
        illustration: errorPicture,
        title: 'No access to this page',
        description: 'This account doesn\'t have permission to open this page.',
      }
    case 'generic':
      return { illustration: errorPicture, title: 'Something went wrong', description: message }
  }
}
