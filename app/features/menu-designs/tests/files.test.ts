import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { pdfOf } from '../utils/pdf'

describe('the PDF', () => {
  const jpeg = new Uint8Array([0xFF, 0xD8, 1, 2, 3, 0x0A, 0xFF, 0xD9])
  const bytes = pdfOf({ jpeg, width: 2480, height: 3508, widthMm: 210, heightMm: 297 })
  const file = new TextDecoder('latin1').decode(bytes)

  it('is one page of the paper\'s size with the picture over all of it', () => {
    expect(file.startsWith('%PDF-1.4\n')).toBe(true)
    expect(file.endsWith('%%EOF')).toBe(true)
    expect(file).toContain('/Count 1')
    expect(file).toContain('/MediaBox[0 0 595.28 841.89]')
    expect(file).toContain('/Width 2480/Height 3508')
    expect(file).toContain('q 595.28 0 0 841.89 0 0 cm /P Do Q')
  })

  it('holds the picture byte for byte, at its stated length', () => {
    const from = file.indexOf('stream\n') + 'stream\n'.length
    expect(Number(/DCTDecode\/Length (\d+)/.exec(file)![1])).toBe(jpeg.length)
    expect([...bytes.slice(from, from + jpeg.length)]).toEqual([...jpeg])
  })

  it('points to where every part really starts', () => {
    const table = Number(/startxref\n(\d+)/.exec(file)![1])
    expect(file.slice(table, table + 4)).toBe('xref')
    const offsets = [...file.slice(table).matchAll(/^(\d{10}) 00000 n $/gm)].map(match => Number(match[1]))
    expect(offsets).toHaveLength(5)
    offsets.forEach((offset, i) => expect(file.slice(offset, offset + 7)).toBe(`${i + 1} 0 obj`))
  })
})

it('every font file has its license beside it', () => {
  const folder = new URL('../fonts/', import.meta.url)
  const files = readdirSync(folder)
  const fonts = files.filter(name => name.endsWith('.woff2')).map(name => name.replace(/(?:-\d+)?\.woff2$/, ''))
  expect(new Set(fonts).size).toBe(6)
  for (const font of fonts) expect(readFileSync(new URL(`${font}.OFL.txt`, folder), 'utf8')).toContain('SIL OPEN FONT LICENSE')
})
