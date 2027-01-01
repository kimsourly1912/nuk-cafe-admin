import { existsSync } from 'node:fs'
import { expect, it } from 'vitest'
import { sharePicture } from '../../app/composables/useSharePreview'

it('a shared link shows the cafe\'s logo, or the app\'s picture when it has none or it\'s a WebP (D339)', () => {
  expect(sharePicture('/media/t/cafe/menu/a.png')).toBe('/media/t/cafe/menu/a.png')
  expect(sharePicture('/media/t/cafe/menu/a.jpg')).toBe('/media/t/cafe/menu/a.jpg')
  for (const url of [null, undefined, '', '/media/t/cafe/menu/a.webp']) expect(sharePicture(url)).toBe('/pwa/icon-512.png')
  expect(existsSync('public/pwa/icon-512.png')).toBe(true)
})
