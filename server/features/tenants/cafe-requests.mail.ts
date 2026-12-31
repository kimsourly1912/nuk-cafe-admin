import type { MailSender } from '#server/features/identity'
import type { OutboxHandler } from '#server/features/platform'

/**
 * The emails of cafe requests (D288), queued in the same batch as the change and sent by
 * `platform:deliver-outbox` (at least once). Plain, short, English (Q21). A payload carries the
 * address and what the text needs, never the platform team's reason for a rejection. Mail to the
 * applicant names their account too (`accountId`), so deleting the account clears what is unsent;
 * mail to the platform team doesn't.
 */

export const CAFE_REQUEST_MAIL_KINDS = {
  /** To each super admin: someone asked for a cafe. */
  received: 'tenants.cafe-request-received',
  approved: 'tenants.cafe-request-approved',
  rejected: 'tenants.cafe-request-rejected',
} as const

interface MailOptions {
  appName: string
  /** The site's address (`NUXT_PUBLIC_SITE_URL`), for links; without one the emails have none. */
  siteUrl: string | undefined
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c]!)

function mail(to: string, subject: string, paragraphs: string[], link?: { label: string, url: string }) {
  const text = [...paragraphs, ...(link ? [`${link.label}: ${link.url}`] : [])].join('\n\n')
  const html = [
    ...paragraphs.map(p => `<p>${escapeHtml(p)}</p>`),
    ...(link ? [`<p><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></p>`] : []),
  ].join('')
  return { to, subject, text, html }
}

const linkTo = (siteUrl: string | undefined, path: string) => siteUrl ? `${siteUrl.replace(/\/+$/, '')}${path}` : undefined

function field(payload: Record<string, unknown>, key: string): string {
  const value = payload[key]
  if (typeof value !== 'string' || !value) throw new Error(`Cafe request mail payload needs "${key}"`)
  return value
}

export function receivedMail(to: string, request: { requestId: string, cafeName: string }, options: MailOptions) {
  const url = linkTo(options.siteUrl, `/platform/requests/${request.requestId}`)
  return mail(to, `New cafe request: ${request.cafeName}`, [
    `Someone asked for a cafe named "${request.cafeName}" on ${options.appName}. Open the request to approve or reject it.`,
    options.appName,
  ], url ? { label: 'Open the request', url } : undefined)
}

export function approvedMail(to: string, cafe: { cafeName: string, slug: string }, options: MailOptions) {
  const url = linkTo(options.siteUrl, `/c/${cafe.slug}/admin`)
  return mail(to, `Your cafe ${cafe.cafeName} is ready`, [
    `Your request was approved: ${cafe.cafeName} is ready on ${options.appName}. Sign in with this email to set up your menu, branches and staff.`,
    options.appName,
  ], url ? { label: 'Open your cafe', url } : undefined)
}

export function rejectedMail(to: string, request: { cafeName: string, message: string | null }, options: MailOptions) {
  const intro = `Your request for ${request.cafeName} on ${options.appName} wasn't approved.`
  return mail(to, `Your request for ${request.cafeName}`, [
    intro,
    request.message ?? 'You can ask again from Your cafes, with more details about your cafe.',
    options.appName,
  ])
}

/** The outbox handlers for cafe request emails, for the delivery task's registry. */
export function cafeRequestMailHandlers(send: MailSender, options: MailOptions): Record<string, OutboxHandler> {
  return {
    [CAFE_REQUEST_MAIL_KINDS.received]: async ({ payload }) => {
      await send(receivedMail(field(payload, 'to'), { requestId: field(payload, 'requestId'), cafeName: field(payload, 'cafeName') }, options))
    },
    [CAFE_REQUEST_MAIL_KINDS.approved]: async ({ payload }) => {
      await send(approvedMail(field(payload, 'to'), { cafeName: field(payload, 'cafeName'), slug: field(payload, 'slug') }, options))
    },
    [CAFE_REQUEST_MAIL_KINDS.rejected]: async ({ payload }) => {
      const message = typeof payload.message === 'string' && payload.message ? payload.message : null
      await send(rejectedMail(field(payload, 'to'), { cafeName: field(payload, 'cafeName'), message }, options))
    },
  }
}
