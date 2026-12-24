import { describe, expect, it } from 'vitest'
import { qrFileName } from '../utils/qr'

describe('qrFileName', () => {
  it('names a table\'s downloads after its label, in any script', () => {
    expect(qrFileName('Table 01')).toBe('table-01-qr')
    expect(qrFileName('Café / Patio #2')).toBe('cafe-patio-2-qr')
    expect(qrFileName('តុ ១')).toBe('តុ-១-qr')
    expect(qrFileName('តុ ២')).toBe('តុ-២-qr')
  })

  it('still names a table called by signs only', () => {
    expect(qrFileName('★')).toBe('table-qr')
  })
})
