import type { CafeRequestPerson, CafeRequestStatus } from '#shared/contracts/cafe-requests'

/** A cafe request's status in the console (D288). */
export const REQUEST_STATUS: Record<CafeRequestStatus, { label: string, color: 'neutral' | 'warning' | 'success' | 'error' }> = {
  pending: { label: 'Waiting', color: 'warning' },
  approved: { label: 'Approved', color: 'success' },
  rejected: { label: 'Rejected', color: 'error' },
  withdrawn: { label: 'Withdrawn', color: 'neutral' },
}

/** "Bea Brown (bea@example.com)"; the email or "Unknown account" when that's all there is. */
export function applicantLabel(person: CafeRequestPerson): string {
  if (person.name && person.email) return `${person.name} (${person.email})`
  return person.name ?? person.email ?? 'Unknown account'
}
