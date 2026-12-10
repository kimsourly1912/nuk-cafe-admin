import { DocsPre, DocsTerm, DocsTermCard, DocsTermList } from '#components'

/**
 * The Markdown components only the docs pages have: a `mermaid` code block draws as a diagram
 * (DocsPre), and the terms (D303): `:docs-term` (a popover in a step), `::docs-term-card` and
 * `::docs-term-list`. The page adds the flow map (D304); a step opened from the map uses these.
 */
export const docsProseComponents = {
  'pre': DocsPre,
  'docs-term': DocsTerm,
  'docs-term-card': DocsTermCard,
  'docs-term-list': DocsTermList,
}
