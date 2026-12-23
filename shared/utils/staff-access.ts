import type { UpdateStaffAccessInput } from '#shared/contracts/staff'

type Access = Pick<UpdateStaffAccessInput, 'admin' | 'memberships'>

/** Compare saved assignments, independent of branch order and the editor's choice of controls. */
export function sameStaffAccess(saved: Access, requested: Access): boolean {
  if (saved.admin !== requested.admin || saved.memberships.length !== requested.memberships.length) return false
  const roles = new Map(saved.memberships.map(m => [m.branchId, m.role]))
  return requested.memberships.every(m => roles.get(m.branchId) === m.role && roles.delete(m.branchId))
}
