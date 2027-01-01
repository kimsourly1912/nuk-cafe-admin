import { describe, expect, it } from 'vitest'
import { TABLE_LABEL_MAX } from '#shared/contracts/branches'
import { CAFE_NAME_MAX } from '#shared/contracts/cafe'
import { qrImage } from '~/utils/qr-code'
import { qrPicture, qrPictureSvg, wrapText } from '../utils/qr-picture'

const VALUE = 'https://cafe.example/table/abcdefghijklmnopqrstuv'
/** Every character as wide as a capital; the browser measures with its own font. */
const graphemes = (text: string) => [...new Intl.Segmenter('km', { granularity: 'grapheme' }).segment(text)].map(part => part.segment)
const measure = (text: string, fontSize: number) => graphemes(text).length * fontSize * 0.7
const pictureOf = (above: string, below: string) => qrPicture({ value: VALUE, above, below }, measure)
/** The font size and lines above or below the code. */
function block(picture: ReturnType<typeof pictureOf>, where: 'above' | 'below') {
  return picture.lines.filter(line => (where === 'above') === (line.y < picture.codeTop))
}

describe('a QR code with its names (D339)', () => {
  it('puts the cafe above the code and the table below it, outside the quiet zone', () => {
    const picture = pictureOf('Moon Cafe', 'Table 01')
    const codeBottom = picture.codeTop + picture.code.size * picture.scale
    expect(picture.lines.map(line => line.text)).toEqual(['Moon Cafe', 'Table 01'])
    // A letter reaches at most half its size below its baseline.
    expect(picture.lines[0]!.y + picture.lines[0]!.fontSize / 2).toBeLessThanOrEqual(picture.codeTop)
    expect(picture.lines[1]!.y - picture.lines[1]!.fontSize).toBeGreaterThanOrEqual(codeBottom)
    expect(picture.height).toBeGreaterThan(codeBottom)
    // The code fills the width, whole pixels to a module, with its own quiet zone.
    expect(picture.code).toEqual(qrImage(VALUE))
    expect(picture.width).toBe(picture.code.size * picture.scale)
    expect(Number.isInteger(picture.scale)).toBe(true)
    expect(picture.width).toBeGreaterThanOrEqual(1024)
  })

  it.each([
    ['Latin words', 'The Coffee House Of Phnom Penh '.repeat(3).slice(0, CAFE_NAME_MAX).trim(), 'Terrace Window No 12'],
    ['one long word', 'W'.repeat(CAFE_NAME_MAX), 'W'.repeat(TABLE_LABEL_MAX)],
    ['Khmer', 'ហាងកាហ្វេភ្នំពេញស្ត្រី'.repeat(4).slice(0, CAFE_NAME_MAX), 'តុខាងក្រៅសួនច្បារ១២'.slice(0, TABLE_LABEL_MAX)],
  ])('fits the longest names and keeps every character: %s', (_, above, below) => {
    const picture = pictureOf(above, below)
    for (const line of picture.lines) expect(measure(line.text, line.fontSize)).toBeLessThanOrEqual(picture.width * 0.84)
    const text = (where: 'above' | 'below') => block(picture, where).map(line => line.text).join('').replaceAll(' ', '')
    expect(text('above')).toBe(above.replaceAll(' ', ''))
    expect(text('below')).toBe(below.replaceAll(' ', ''))
    // The code isn't smaller for it.
    expect(picture.scale).toBe(pictureOf('A', 'B').scale)
  })

  it('sets a long name smaller before it breaks a word', () => {
    const short = block(pictureOf('Moon', 'T1'), 'below')[0]!
    const long = block(pictureOf('Moon', 'WWWWWWWWWWWWWWWWWWWW'), 'below')[0]!
    expect(long.fontSize).toBeLessThan(short.fontSize)
    expect(long.text).toBe('W'.repeat(20))
  })

  it('breaks Khmer between words, and a word too long only between whole characters', () => {
    const name = 'ហាងកាហ្វេភ្នំពេញ'
    const count = (text: string) => graphemes(text).length
    expect(wrapText(name, 5, count)).toEqual(['ហាងកាហ្វេ', 'ភ្នំពេញ'])
    const tight = wrapText('ស្ត្រីភ្នំ', 1, count)
    expect(tight).toEqual(['ស្ត្រី', 'ភ្នំ'])
    // The sign that stacks the next letter never ends a line, nor does a vowel start one.
    for (const line of [...tight, ...wrapText(name.repeat(3), 2, count)]) expect(line).not.toMatch(/\u17D2$|^\p{M}/u)
  })

  it('leaves the cafe\'s line out when its name isn\'t known', () => {
    expect(pictureOf('', 'T1').lines.map(line => line.text)).toEqual(['T1'])
  })

  it('escapes names in the SVG', () => {
    const svg = qrPictureSvg(pictureOf('Tom & "Jerry\'s" <script>\u0001', 'A<B & "C"'))
    expect(svg).toContain('A&lt;B &amp; &quot;C&quot;</text>')
    expect(svg).toContain('Tom &amp; &quot;Jerry&apos;s&quot;')
    expect(svg).not.toMatch(/<script|\p{Cc}/u)
    expect(svg).toContain(`d="${qrImage(VALUE).path}"`)
  })

  it('draws the file black on white with the code where the picture puts it', () => {
    const picture = pictureOf('Moon', 'T1')
    const svg = qrPictureSvg(picture)
    expect(svg).toContain(`viewBox="0 0 ${picture.width} ${picture.height}"`)
    expect(svg).toContain(`<rect width="${picture.width}" height="${picture.height}" fill="#fff"/>`)
    expect(svg).toContain(`translate(0 ${picture.codeTop}) scale(${picture.scale})`)
  })
})
