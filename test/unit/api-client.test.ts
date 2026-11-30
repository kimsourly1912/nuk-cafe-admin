import { describe, expect, it } from 'vitest'
import { contractRequest } from '../../app/utils/contract-request'

// The app's typed client (docs/plans/api-contract.md) turns a contract procedure's input into the
// `apiFetch` call a hand-written one made.
describe('the app\'s contract request', () => {
  it('drops the cafe (apiFetch adds the page\'s), fills path ids, and sends the rest as the body', () => {
    expect(contractRequest({ method: 'PATCH', path: '/c/{slug}/admin/items/{itemId}' }, { itemId: 'a/b', version: 2 }))
      .toEqual({ path: '/admin/items/a%2Fb', method: 'PATCH', body: { version: 2 } })
  })

  it('sends a read\'s input as the query', () => {
    expect(contractRequest({ method: 'GET', path: '/c/{slug}/admin/staff' }, { page: 2 }))
      .toEqual({ path: '/admin/staff', method: 'GET', query: { page: 2 } })
  })

  it('sends a delete\'s version as the query (its input passed flat)', () => {
    expect(contractRequest({ method: 'DELETE', path: '/c/{slug}/admin/furniture-looks/{lookId}' }, { lookId: 'l1', version: 3 }))
      .toEqual({ path: '/admin/furniture-looks/l1', method: 'DELETE', query: { version: 3 } })
  })

  it('refuses a missing path id instead of calling a wrong address', () => {
    expect(() => contractRequest({ method: 'GET', path: '/c/{slug}/admin/items/{itemId}' }, {})).toThrow('needs `itemId`')
  })
})
