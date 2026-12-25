import type { CafeRequestDetail, CafeRequestPerson, CafeRequestStatus } from '#shared/contracts/cafe-requests'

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

/** What happened to a request that no longer waits, for someone who was about to change it; `undefined` while it waits. */
export function decisionLine(request: Pick<CafeRequestDetail, 'status' | 'decidedBy'>): string | undefined {
  if (request.status === 'pending') return undefined
  if (request.status === 'withdrawn') return 'The applicant withdrew this request.'
  const who = request.decidedBy ? applicantLabel(request.decidedBy) : 'The platform team'
  return `${who} already ${request.status === 'approved' ? 'approved' : 'rejected'} this request.`
}

/** What Edit changes, for merging a newer version with what was typed (`mergeFormChanges`). */
export const requestForm = (request: CafeRequestDetail) => ({ cafeName: request.cafeName, slug: request.slug, branchName: request.branchName, timezone: request.timezone })
export const REQUEST_FORM_PARTS = [
  { label: 'Cafe name', keys: ['cafeName'] },
  { label: 'Web address', keys: ['slug'] },
  { label: 'First branch', keys: ['branchName'] },
  { label: 'Time zone', keys: ['timezone'] },
] as const
