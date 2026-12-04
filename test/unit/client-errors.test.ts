import { describe, expect, it } from 'vitest'
import type { ClientErrorReport } from '../../shared/contracts/client-errors'
import { ApiError } from '../../app/utils/api-error'
import { CLIENT_ERROR_REPORT_LIMIT, createClientErrorReporter } from '../../app/utils/client-errors'

// Browser errors reported to the server (D149): what is sent, what isn't, and how often.

const build = '7ab563ac-0d0f-4115-b9e3-7fe93cc68d19'

function reporter() {
  const sent: ClientErrorReport[] = []
  let area: ClientErrorReport['area'] = 'admin'
  const { report } = createClientErrorReporter({ send: r => sent.push(r), area: () => area, build })
  function setArea(next: ClientErrorReport['area']) {
    area = next
  }
  return { report, sent, setArea }
}

describe('browser error reports', () => {
  it('sends an allowlisted code, app area and build without the error text or stack', () => {
    const { report, sent } = reporter()
    const error = new TypeError('Private name and person@example.test')
    error.stack = '/c/private-cafe/admin/products/private-id'
    report('vue', error)
    expect(sent).toEqual([{ kind: 'vue', code: 'TypeError', area: 'admin', build }])
  })

  it('omits an unrecognized build format and maps custom error names to a fixed code', () => {
    const sent: ClientErrorReport[] = []
    const { report } = createClientErrorReporter({ send: r => sent.push(r), area: () => 'shop', build: 'person@example.test' })
    const error = new Error('secret text')
    error.name = 'customer-specific error name'
    report('error', error)
    expect(sent).toEqual([{ kind: 'error', code: 'OtherError', area: 'shop' }])
  })

  it('skips our API\'s failures (the server logged them) and cancelled requests', () => {
    const { report, sent } = reporter()
    report('rejection', new ApiError('Server error', { kind: 'server', status: 500 }))
    report('rejection', new DOMException('The operation was aborted.', 'AbortError'))
    report('rejection', undefined)
    expect(sent).toEqual([])
  })

  it('deduplicates the safe fields across distinct messages and caps reports per page load', () => {
    const { report, sent, setArea } = reporter()
    report('error', new Error('same'))
    report('error', new Error('different'))
    expect(sent).toHaveLength(1)
    for (const area of ['admin', 'counter', 'platform', 'shop', 'table', 'site'] as const) {
      setArea(area)
      report('error', new Error())
      report('rejection', new TypeError())
      report('vue', new ReferenceError())
    }
    expect(sent).toHaveLength(CLIENT_ERROR_REPORT_LIMIT)
  })

  it('classifies a thrown value without reading or converting its contents', () => {
    const { report, sent } = reporter()
    report('rejection', {
      toString() {
        throw new Error('must not be read')
      },
    })
    expect(sent).toEqual([{ kind: 'rejection', code: 'NonError', area: 'admin', build }])
  })
})
