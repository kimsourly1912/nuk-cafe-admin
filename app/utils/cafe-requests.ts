import type { CafeRequestStatus, MyCafeRequest } from '#shared/contracts/cafe-requests'

/**
 * The signed-in account's own cafe requests (D288), as the applicant sees them: Your cafes, the site
 * root's header and the customer site's account menu (each a different feature) show the same one.
 */

/** The request to show: the newest, while it waits or after it was rejected. */
export function shownRequest(requests: readonly MyCafeRequest[] | null | undefined): MyCafeRequest | undefined {
  const latest = requests?.[0]
  return latest && (latest.status === 'pending' || latest.status === 'rejected') ? latest : undefined
}

/** A request's status as the applicant reads it (the console has its own labels). */
export const MY_REQUEST_STATUS: Record<CafeRequestStatus, { label: string, color: 'neutral' | 'warning' | 'success' | 'error' }> = {
  pending: { label: 'Waiting for review', color: 'warning' },
  approved: { label: 'Approved', color: 'success' },
  rejected: { label: 'Not approved', color: 'error' },
  withdrawn: { label: 'Withdrawn', color: 'neutral' },
}
