/**
 * The technical words the docs explain (D303): the `terms` collection, read once and shared by the
 * Terms page, the term cards and the popovers (one query for the whole visit).
 */

export interface DocsTerm {
  id: string
  title: string
  what: string
  why: string
  example: string
}

/** Where a term's full entry is. */
export const termPath = (id: string) => `/docs/concepts/terms#${id}`

export function useDocsTerms() {
  const { data, status } = useLazyAsyncData('tester-docs:terms', async () => {
    const rows = await queryCollection('terms').all()
    return rows
      .map((row): DocsTerm => ({ id: row.stem.split('/').at(-1)!, title: row.title, what: row.what, why: row.why, example: row.example }))
      .sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }))
  }, { server: false })
  const terms = computed(() => data.value ?? [])
  const byId = computed(() => new Map(terms.value.map(term => [term.id, term])))
  return { terms, byId, status }
}

/** A term's text split at backticks: the odd parts are code. */
export function inlineParts(text: string): { code: boolean, text: string }[] {
  return text.split('`').map((part, index) => ({ code: index % 2 === 1, text: part })).filter(part => part.text)
}
