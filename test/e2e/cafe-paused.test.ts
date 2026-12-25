import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { expect, inject, it } from 'vitest'
import { asNewVisitor } from './support/client-address'
import { e2eDatabase } from './support/database'
import { setupE2e } from './support/mock-api'

await setupE2e()

// The platform pauses a cafe while a customer follows an order there (D142, D319), on the built
// server and its seeded database, no mocks. Resting Cafe is only this file's.

const cafe = inject('shopSeed').restingCafe
const { dbFile } = inject('shopSeed')

async function setStatus(status: 'active' | 'suspended') {
  const client = e2eDatabase(dbFile)
  try {
    await client.execute({ sql: 'update organization set status = ? where id = ?', args: [status, cafe.id] })
  }
  finally {
    client.close()
  }
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).filter({ visible: true })

it('the order page says the cafe is paused, keeps checking, and shows the order again after Resume', { timeout: 120_000 }, async () => {
  const page = await createPage()
  await asNewVisitor(page)
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.goto(url(`/c/${cafe.slug}`), { waitUntil: 'hydration' })
  await button(page, `Add ${cafe.itemName} to order`).first().click()
  await page.getByRole('complementary', { name: 'Your order' }).getByRole('link', { name: 'Review order' }).click()
  await page.getByLabel('Your name').fill('Patient guest')
  await button(page, 'Place order · $3.00').click()
  const number = page.getByRole('heading', { name: /^Your number \d{3}$/ })
  await number.waitFor()

  try {
    await setStatus('suspended')
    await page.getByText('Resting Cafe is paused right now').waitFor({ timeout: 25_000 })
    expect(await page.getByText('Check your connection').count()).toBe(0)
    expect(await number.count()).toBe(0)
  }
  finally {
    await setStatus('active')
  }
  // Nobody touches the page: its own slow check finds the cafe open again.
  await number.waitFor({ timeout: 45_000 })
  expect(await page.getByText('is paused right now').count()).toBe(0)
})
