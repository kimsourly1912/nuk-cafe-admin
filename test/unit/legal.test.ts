import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import * as privacy from '~/features/platform/content/privacy'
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

it('the privacy page names Google sign-in, the order message on Telegram and what guests leave (D338)', () => {
  const page = JSON.stringify(privacy)
  for (const said of [
    'If you choose Continue with Google, Google tells us your name and email address.',
    'We don’t get your Google password, and we don’t keep your Google photo.',
    'If you ask for a message when your order is ready, we use your Telegram chat only for that message.',
    'and the device type and IP address, to protect the service',
  ]) expect(page).toContain(said)
})

it('promises no points, which aren\'t built (D338, QV2)', () => {
  const account = join(import.meta.dirname, '../../app/features/account')
  const files = readdirSync(account, { recursive: true, encoding: 'utf8' }).filter(file => /\.(?:vue|ts)$/.test(file))
  expect(files.length).toBeGreaterThan(20)
  expect(files.filter(file => /\bpoints\b/i.test(readFileSync(join(account, file), 'utf8')))).toEqual([])
})
