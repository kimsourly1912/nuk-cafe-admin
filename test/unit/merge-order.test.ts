import { describe, expect, it } from 'vitest'
import { mergeOrder } from '../../app/utils/merge-order'

describe('mergeOrder', () => {
  it('keeps a local order in line with the latest list', () => {
    // 'c' was deleted elsewhere, 'h' was added elsewhere.
    expect(mergeOrder(['d', 'c', 'a'], ['a', 'd', 'h'])).toEqual(['d', 'a', 'h'])
    expect(mergeOrder([], ['b', 'a'])).toEqual(['b', 'a'])
    expect(mergeOrder(['b', 'a'], [])).toEqual([])
  })
})
