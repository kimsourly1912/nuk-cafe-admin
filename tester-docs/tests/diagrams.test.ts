// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Every Mermaid diagram in the tester docs parses with the installed Mermaid: a broken one shows
 * only a warning and its text on the page (DocsPre), which a reader may take for the drawing.
 */
const CONTENT = 'tester-docs/content'
const markdownFiles = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name)
  return statSync(path).isDirectory() ? markdownFiles(path) : path.endsWith('.md') ? [path] : []
})

const diagrams = markdownFiles(CONTENT).flatMap((file) => {
  const text = readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  return [...text.matchAll(/^```mermaid[^\n]*\n([\s\S]*?)^```/gm)].map((match, k) => ({ name: `${file.replaceAll('\\', '/')} #${k + 1}`, code: match[1]! }))
})

describe('tester docs diagrams', () => {
  it('finds the diagrams', () => {
    expect(diagrams.length).toBeGreaterThan(0)
  })

  it.each(diagrams)('$name parses', async ({ code }) => {
    const { default: mermaid } = await import('mermaid')
    await expect(mermaid.parse(code)).resolves.toBeTruthy()
  })
})

/** Every `:docs-flow-figure{art name}` names a figure in `app/flow-art/`, which draws valid SVG. */
const figureUses = markdownFiles(CONTENT).flatMap((file) => {
  const text = readFileSync(file, 'utf8')
  return [...text.matchAll(/:docs-flow-figure\{art="([^"]+)" name="([^"]+)"\}/g)]
    .map(match => ({ name: `${file.replaceAll('\\', '/')}: ${match[1]}/${match[2]}`, art: match[1]!, figure: match[2]! }))
})

describe('tester docs figures', () => {
  it.each(figureUses)('$name exists and draws valid SVG', async ({ art, figure }) => {
    const { flowArt } = await import('../app/flow-art')
    const found = flowArt[art]?.figures?.[figure]
    expect(found, `${art} has no figure ${figure}`).toBeDefined()
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${found!.size[0]} ${found!.size[1]}">${found!.draw()}</svg>`
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
    expect(doc.querySelector('parsererror')).toBeNull()
  })
})
