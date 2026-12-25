import { describe, expect, it } from 'vitest'
import { clientAddress } from '#server/utils/client-address'

describe('the address limits count (D321)', () => {
  it('an IPv4 visitor is that address, also when written as IPv6', () => {
    expect(clientAddress('203.0.113.7')).toBe('203.0.113.7')
    expect(clientAddress('::ffff:203.0.113.7')).toBe('203.0.113.7')
  })

  it('one IPv6 connection is one visitor, the next network another', () => {
    const first = clientAddress('2001:db8:0:12::1')
    expect(first).toBe('2001:db8:0:12::/64')
    expect(clientAddress('2001:0DB8:0000:0012:ffff:1:2:3')).toBe(first)
    expect(clientAddress('2001:db8:0:13::1')).not.toBe(first)
    expect(clientAddress('::1')).toBe('0:0:0:0::/64')
  })

  it.each([undefined, null, '', ' ', 'unknown', '203.0.113.7, 198.51.100.2', '203.0.113.999', '1.2.3', '1::2::3', '1:2:3', '1:2:3:4:5:6:7:8:9', 'g::1'])('%j names no visitor', (value) => {
    expect(clientAddress(value)).toBeUndefined()
  })
})
