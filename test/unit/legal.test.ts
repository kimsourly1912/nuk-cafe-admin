import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { contactEmailAddress } from '~/utils/legal'

// The public Terms and Privacy pages: their contact setting, and the placeholder links they replaced.

it('shows the contact setting only when it is one email address', () => {
  expect(contactEmailAddress('hello@cafe.test')).toBe('hello@cafe.test')
  for (const setting of ['', '  ', 'hello', 'hello@cafe', '[contact email]', 'a@b.test?bcc=c@d.test', 'a@b.test, c@d.test', undefined, 12345]) expect(contactEmailAddress(setting), String(setting)).toBeNull()
})

it('links nowhere to example.com in the app', () => {
  const app = join(import.meta.dirname, '../../app')
  const files = readdirSync(app, { recursive: true, encoding: 'utf8' }).filter(file => /\.(?:vue|ts)$/.test(file) && !/\.test\.ts$/.test(file))
  expect(files.length).toBeGreaterThan(100)
  expect(files.filter(file => /\/\/(?:[\w-]+\.)*example\.com/.test(readFileSync(join(app, file), 'utf8')))).toEqual([])
})
