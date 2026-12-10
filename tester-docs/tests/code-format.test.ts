import { describe, expect, it } from 'vitest'
import { formatDocsCode, highlightDocsCode } from '../app/utils/docs-code-format'

/** Snippets shaped like the Table QR page's: whole statements and fragments. */
describe('formatDocsCode', () => {
  it('breaks a long call at its arguments, one per line', async () => {
    const code = `const { data, error, refresh } = useApiQuery('menu:table', request => apiClient.tables.scan({ token: token.value }, request))`
    const formatted = await formatDocsCode(code, 60)
    expect(formatted).not.toBeNull()
    for (const line of formatted!.split('\n')) expect(line.length).toBeLessThanOrEqual(60)
    expect(formatted).toContain('useApiQuery(\n')
  })

  it('formats a fragment Prettier cannot parse alone: object members', async () => {
    const code = `// The headers' route rules\n'/table/**': { headers: tokenEntryHeaders },\n\n'/table/**': { ssr: false },`
    expect(await formatDocsCode(code, 60)).toBe(`// The headers' route rules\n'/table/**': { headers: tokenEntryHeaders },\n\n'/table/**': { ssr: false },`)
  })

  it('formats a fragment Prettier cannot parse alone: a return outside its function', async () => {
    const code = `if (!row) throw tableNotFound()\nreturn { cafe: { slug: row.tenantSlug, name: row.tenantName }, branch: { id: row.branchId, name: row.branchName } }`
    const formatted = await formatDocsCode(code, 60)
    expect(formatted?.split('\n')[0]).toBe('if (!row) throw tableNotFound()')
    expect(formatted).toContain('return {\n  cafe: {')
    for (const line of formatted!.split('\n')) expect(line.length).toBeLessThanOrEqual(60)
  })

  it('keeps a shortened argument list (…) as written', async () => {
    expect(await formatDocsCode(`const table = useSessionStorage('nuk-cafe:table', …)`, 80)).toBe(`const table = useSessionStorage('nuk-cafe:table', …)`)
  })

  it('returns null for code no context parses', async () => {
    expect(await formatDocsCode('this is not ) code (', 80)).toBeNull()
  })
})

describe('highlightDocsCode', () => {
  it('gives lines like the build: theme variables, each line ending in its newline, blank lines kept', async () => {
    const html = await highlightDocsCode('const a = 1\n\nconst b = 2', 'ts')
    expect(html).toContain('--shiki-default:')
    expect(html).toContain('--shiki-dark:')
    expect(html.match(/<span class="line">/g)).toHaveLength(3)
    expect(html).not.toContain('</span>\n<span class="line"')
  })
})
