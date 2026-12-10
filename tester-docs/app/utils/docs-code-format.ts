/**
 * Formats a docs code block line by line for the reader who asks (DocsPre's format button): Prettier
 * breaks long lines where the code allows (arguments, object members, conditions) to fit the block's
 * width, and Shiki colours the result with the same themes as the build. Both load on the first
 * press only, like Mermaid, so pages that never format download neither.
 *
 * A docs block is often a fragment (an object member, a `return` outside its function, a route rule),
 * which Prettier can't parse alone. Each fragment is tried as written, then inside a function body, an
 * object and a class; the wrapper's lines are removed again. `…` (a shortened argument list, flow docs
 * Part 7) stands in as an identifier while formatting.
 */
import type { HighlighterCore } from 'shiki/core'

const ELLIPSIS = '…'
const ELLIPSIS_STAND_IN = '__docsEllipsis__'
const INDENT = '  '

/** The contexts a fragment is tried in, in order: as written first. */
const CONTEXTS = [
  { before: '', after: '' },
  { before: 'async function __docs() {\n', after: '\n}' },
  { before: 'const __docs = {\n', after: '\n}' },
  { before: 'class __Docs {\n', after: '\n}' },
]

/** The languages the format button formats: TypeScript's parser reads plain JavaScript too. */
export const FORMATTABLE_LANGUAGES = ['ts', 'typescript', 'js', 'javascript']

/** Prettier set to the repository's style (ESLint stylistic): no semicolons, single quotes. */
async function prettierFormat(source: string, printWidth: number) {
  const [{ format }, typescript, estree] = await Promise.all([
    import('prettier/standalone'),
    import('prettier/plugins/typescript'),
    import('prettier/plugins/estree'),
  ])
  return format(source, {
    parser: 'typescript',
    plugins: [typescript, estree],
    printWidth,
    semi: false,
    singleQuote: true,
    trailingComma: 'all',
    arrowParens: 'avoid',
  })
}

/** Removes a context's first and last lines and the one indent level it added. */
function unwrap(formatted: string) {
  const lines = formatted.trimEnd().split('\n').slice(1, -1)
  return lines.map(line => (line.startsWith(INDENT) ? line.slice(INDENT.length) : line)).join('\n')
}

/** The code formatted to `printWidth` characters, or null when no context parses it. */
export async function formatDocsCode(code: string, printWidth: number): Promise<string | null> {
  const source = code.replaceAll(ELLIPSIS, ELLIPSIS_STAND_IN)
  for (const context of CONTEXTS) {
    const wrapped = context.before !== ''
    try {
      // A wrapper indents the code one level: give that width back.
      const formatted = await prettierFormat(`${context.before}${source}${context.after}`, printWidth + (wrapped ? INDENT.length : 0))
      const result = wrapped ? unwrap(formatted) : formatted.trimEnd()
      return result.replaceAll(ELLIPSIS_STAND_IN, ELLIPSIS)
    }
    catch {
      // Not valid in this context: try the next one.
    }
  }
  return null
}

let highlighter: Promise<HighlighterCore> | undefined

/** One highlighter for the page, with the build's themes and languages (tester-docs/nuxt.config.ts). */
function getHighlighter() {
  highlighter ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
      import('shiki/core'),
      import('shiki/engine/javascript'),
    ])
    return createHighlighterCore({
      themes: [import('shiki/themes/github-light.mjs'), import('shiki/themes/github-dark.mjs')],
      langs: [import('shiki/langs/typescript.mjs'), import('shiki/langs/javascript.mjs')],
      engine: createJavaScriptRegexEngine(),
    })
  })()
  return highlighter
}

/**
 * The code's lines coloured like the build's: `span.line` elements with `--shiki-default`,
 * `--shiki-light` and `--shiki-dark` variables, which the build's colour rules for `.shiki` read.
 * Each line ends in its own newline (as the build's do), so an empty line keeps its height.
 */
export async function highlightDocsCode(code: string, language: string): Promise<string> {
  const shiki = await getHighlighter()
  const lang = language === 'js' || language === 'javascript' ? 'javascript' : 'typescript'
  const html = shiki.codeToHtml(code, {
    lang,
    themes: { default: 'github-light', light: 'github-light', dark: 'github-dark' },
    defaultColor: false,
    transformers: [{ line: node => void node.children.push({ type: 'text', value: '\n' }) }],
  })
  const inner = /<code[^>]*>([\s\S]*)<\/code>/.exec(html)?.[1] ?? ''
  // Shiki also joins the lines with a newline: the lines are blocks, so that would add a blank line.
  return inner.replaceAll('</span>\n<span class="line"', '</span><span class="line"')
}
