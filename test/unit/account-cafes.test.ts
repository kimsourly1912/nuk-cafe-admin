import { describe, expect, it } from 'vitest'
import type { AccountCafe } from '#shared/contracts/cafe'
import { changePasswordTargetOf, otherAccess, otherCafes, workspaceUrl } from '~/utils/account-cafes'

const cafe = (slug: string, overrides: Partial<AccountCafe> = {}): AccountCafe => ({ slug, name: slug, logoUrl: null, status: 'active', workspaces: ['admin', 'counter'], ...overrides })

describe('switching cafes', () => {
  it('offers the other cafes where the workspace opens: of a paused one, only its counter (D320)', () => {
    const cafes = [cafe('nuk'), cafe('brown-bean', { workspaces: ['counter'] }), cafe('quiet-corner', { status: 'suspended' }), cafe('tea-house')]
    expect(otherCafes(cafes, 'nuk', 'admin').map(c => c.slug)).toEqual(['tea-house'])
    expect(otherCafes(cafes, 'nuk', 'counter').map(c => c.slug)).toEqual(['brown-bean', 'quiet-corner', 'tea-house'])
    expect(otherCafes(null, 'nuk', 'admin')).toEqual([])
  })

  it('names each workspace\'s address in the cafe', () => {
    expect(workspaceUrl('brown-bean', 'admin')).toBe('/c/brown-bean/admin')
    expect(workspaceUrl('brown-bean', 'counter')).toBe('/c/brown-bean/counter')
  })
})

describe('a refused sign-in (D239)', () => {
  it('names this cafe\'s other workspace and whether another cafe opens; nothing for an account that works nowhere', () => {
    // A manager at the admin sign-in: this cafe's counter.
    expect(otherAccess([cafe('nuk', { workspaces: ['counter'] })], 'nuk', 'admin')).toEqual({ here: 'counter', elsewhere: false, platform: false })
    // Another cafe's owner or staff: Your cafes, whatever the workspace there.
    expect(otherAccess([cafe('brown-bean')], 'nuk', 'admin')).toEqual({ here: null, elsewhere: true, platform: false })
    expect(otherAccess([cafe('brown-bean', { workspaces: ['counter'] })], 'nuk', 'counter')).toEqual({ here: null, elsewhere: true, platform: false })
    expect(otherAccess([cafe('nuk', { workspaces: ['counter'] }), cafe('brown-bean')], 'nuk', 'admin')).toEqual({ here: 'counter', elsewhere: true, platform: false })
    // A platform team account with no cafe: the console.
    expect(otherAccess([], 'nuk', 'admin', true)).toEqual({ here: null, elsewhere: false, platform: true })
    // A customer: nothing, so the sign-in signs out again.
    expect(otherAccess([], 'nuk', 'admin')).toBeNull()
    // Paused cafes: their counter still opens, their admin doesn't (D320).
    expect(otherAccess([cafe('nuk', { workspaces: ['counter'], status: 'suspended' })], 'nuk', 'admin')).toEqual({ here: 'counter', elsewhere: false, platform: false })
    expect(otherAccess([cafe('nuk', { status: 'suspended' })], 'nuk', 'counter')).toBeNull()
    expect(otherAccess([cafe('quiet-corner', { status: 'suspended' })], 'nuk', 'admin')).toEqual({ here: null, elsewhere: true, platform: false })
  })

  it('at the platform console (no cafe): Your cafes for a cafe\'s staff, nothing for a customer (D241)', () => {
    expect(otherAccess([cafe('nuk', { workspaces: ['counter'] })], '', 'console')).toEqual({ here: null, elsewhere: true, platform: false })
    expect(otherAccess([cafe('nuk', { status: 'suspended' })], '', 'console')).toEqual({ here: null, elsewhere: true, platform: false })
    expect(otherAccess([], '', 'console')).toBeNull()
  })
})

describe('changePasswordTargetOf (Q3, D241)', () => {
  it('names the first active cafe\'s admin, else its counter, else the console for the team; nothing otherwise', () => {
    expect(changePasswordTargetOf([cafe('quiet', { status: 'suspended' }), cafe('nuk')], false)).toEqual({ path: '/c/nuk/admin/change-password', name: 'nuk\'s admin app' })
    expect(changePasswordTargetOf([cafe('nuk', { workspaces: ['counter'] })], true)).toEqual({ path: '/c/nuk/counter/change-password', name: 'nuk\'s counter' })
    expect(changePasswordTargetOf([], true)).toEqual({ path: '/platform/change-password', name: 'the platform console' })
    expect(changePasswordTargetOf([cafe('nuk', { status: 'suspended' })], false)).toBeNull()
  })
})
