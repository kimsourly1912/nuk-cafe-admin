import type { Page, Route } from 'playwright-core'
import { describe, expect, inject, it } from 'vitest'
import { asNewVisitor } from './support/client-address'
import { gotoHydrated, openTabs, setupE2e } from './support/mock-api'
import type { SeedCustomer } from './support/seed'

await setupE2e()

// Two tabs of one browser that sign in to two accounts within seconds, against the real server
// (D334). The browser keeps one sign-in, the last answer's: both tabs must show that account.

const { shopperA, shopperB } = inject('shopSeed').customers
const PHONE = { width: 390, height: 844 }

function gate() {
  let open!: () => void
  const opened = new Promise<void>(resolve => (open = resolve))
  return { opened, open }
}

async function openSignIn(redirect: string) {
  const tabs = await openTabs(2) as [Page, Page]
  for (const tab of tabs) {
    await asNewVisitor(tab)
    await tab.setViewportSize(PHONE)
    await gotoHydrated(tab, `/sign-in?redirect=${redirect}`)
  }
  return tabs
}

async function signIn(page: Page, customer: SeedCustomer) {
  await page.getByLabel('Email').fill(customer.email)
  await page.getByLabel('Password', { exact: true }).fill(customer.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}

/** Whose sign-in the browser holds: what the server answers for its cookie. */
const signedInAs = (page: Page) => page.evaluate(async () => ((await (await fetch('/api/auth/get-session')).json()) as { user: { email: string } } | null)?.user.email)

const accountButton = (page: Page, customer: SeedCustomer) => page.getByRole('button', { name: `account: ${customer.name}` }).filter({ visible: true })

/** Holds the tab's sign-in before it is sent. */
async function holdSignIn(page: Page) {
  const pressed = gate()
  const send = gate()
  await page.route('**/api/auth/sign-in/email', async (route) => {
    pressed.open()
    await send.opened
    await route.continue()
  })
  return { pressed: pressed.opened, send: send.open }
}

/** Holds the answer to the tab's next account check: read by the server now, given to the page later. */
async function holdCheck(page: Page) {
  const read = gate()
  const answer = gate()
  let held = false
  await page.route('**/api/auth/get-session', async (route: Route) => {
    if (held) return route.continue()
    held = true
    const response = await route.fetch()
    read.open()
    await answer.opened
    // The page may have dropped this check meanwhile.
    await route.fulfill({ response }).catch(() => {})
  })
  return { read: read.opened, answer: answer.open }
}

describe('two tabs sign in to two accounts at the same moment', () => {
  it('a sign-in that answers after the other tab\'s is the one both tabs show', async () => {
    const tabs = await openSignIn('/c/nuk')
    const [first, second] = tabs
    const late = await holdSignIn(first)
    await signIn(first, shopperA)
    await late.pressed
    await signIn(second, shopperB)
    await accountButton(second, shopperB).waitFor()

    late.send()
    for (const tab of tabs) await accountButton(tab, shopperA).waitFor()
    expect(await signedInAs(first)).toBe(shopperA.email)
  })

  it('a sign-in during the other tab\'s account check is the one both tabs show', async () => {
    const tabs = await openSignIn('/cafes')
    const [first, second] = tabs
    const late = await holdSignIn(second)
    await signIn(second, shopperB)
    await late.pressed
    const firstCheck = await holdCheck(first)
    await signIn(first, shopperA)
    await firstCheck.read

    const secondCheck = await holdCheck(second)
    late.send()
    await secondCheck.read
    firstCheck.answer()
    // Time for the first tab to use its answer, from before the second sign-in.
    await first.waitForTimeout(500)
    secondCheck.answer()

    for (const tab of tabs) await tab.getByText(`Signed in as ${shopperB.email}`).waitFor()
    expect(await signedInAs(first)).toBe(shopperB.email)
    // Still so once every answer is in.
    await first.waitForTimeout(500)
    for (const tab of tabs) expect(await tab.getByText(`Signed in as ${shopperA.email}`).count()).toBe(0)
  })
})
