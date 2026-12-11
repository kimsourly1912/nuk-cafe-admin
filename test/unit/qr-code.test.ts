import { expect, it } from 'vitest'
import { qrImage, qrSvg } from '../../app/utils/qr-code'

it('keeps four blank modules on every side of the displayed and exported QR', () => {
  const value = 'https://cafe.example/table/abcdefghijklmnopqrstuv'
  const { size, path } = qrImage(value)
  const modules = Array.from(path.matchAll(/M(\d+) (\d+)/g))
  const xs = modules.map(match => Number(match[1]))
  const ys = modules.map(match => Number(match[2]))

  expect(Math.min(...xs)).toBe(4)
  expect(Math.min(...ys)).toBe(4)
  expect(size - 1 - Math.max(...xs)).toBe(4)
  expect(size - 1 - Math.max(...ys)).toBe(4)

  const svg = qrSvg(value)
  expect(svg).toContain(`<rect width="${size}" height="${size}" fill="#fff"/>`)
  expect(svg).toContain(`<path d="${path}" fill="#000"/>`)
})
