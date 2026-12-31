import type { Browser, BrowserContext, ConsoleMessage, Page, Request } from 'playwright-core'

/**
 * What a page's browser reported that no test assertion looks at (D251): a console error, a
 * hydration message, an uncaught error, a request to our server that failed or answered 5xx.
 * `captureFailures` (failure-capture.ts) reads it for every page a test opened and fails a passing
 * test that has any, unless the test allowed it with `allowBrowserProblems`.
 *
 * Read after the test: messages and errors from Playwright's own history (`page.consoleMessages()`,
 * `pageErrors()`: the last 200 of each page still open), failed requests from `recordRequests`. A
 * page the test closed itself is not checked.
 */

/** Patterns the current test expects; cleared after every test. */
const allowed: RegExp[] = []

/**
 * Lets the current test's pages report problems that match: a test that answers 500 on purpose,
 * or cuts the network. Call it in the test, with a pattern as narrow as the problem it expects:
 * `allowBrowserProblems(/POST \/api\/c\/nuk\/admin\/categories → 500/)`.
 */
export function allowBrowserProblems(...patterns: RegExp[]) {
  allowed.push(...patterns)
}

/** The problems no `allowBrowserProblems` pattern of the current test matches. */
export function unexpectedProblems(problems: string[]) {
  return problems.filter(problem => !allowed.some(pattern => pattern.test(problem)))
}

/** Forgets the current test's allowed patterns (after each test). */
export function resetAllowedProblems() {
  allowed.length = 0
}

/** Each browser window's requests that failed or answered 5xx, as they happened. */
const failedRequests = new WeakMap<BrowserContext, Request[]>()

/** Each browser window's requests that have no answer yet. */
const pendingRequests = new WeakMap<BrowserContext, Set<Request>>()

/** How many requests the window's open tabs are waiting for right now. */
export function pendingCount(context: BrowserContext) {
  const pending = pendingRequests.get(context)
  if (!pending) throw new Error('No requests were recorded for this window: open it after `setupE2e`.')
  return [...pending].filter(request => !request.serviceWorker() && !frameOf(request)?.page().isClosed()).length
}

/** The frame that made the request. A new tab's first request has none until its page is there: Playwright throws. */
function frameOf(request: Request) {
  try {
    return request.frame()
  }
  catch {
    return undefined
  }
}

/**
 * Remembers every request that fails or answers 5xx, in every page the browser opens from now on.
 * Playwright's `page.requests()` keeps only the last 100, and one page can make more than that by
 * itself (`/sign-in` fetches chunks ahead), so an early 500 could be gone when the test ended.
 */
export function recordRequests(browser: Browser) {
  for (const context of browser.contexts()) recordContext(context)
  browser.on('context', recordContext)
}

function recordContext(context: BrowserContext) {
  if (failedRequests.has(context)) return
  const requests: Request[] = []
  failedRequests.set(context, requests)
  const pending = new Set<Request>()
  pendingRequests.set(context, pending)
  context.on('request', request => pending.add(request))
  context.on('requestfinished', request => pending.delete(request))
  context.on('requestfailed', (request) => {
    pending.delete(request)
    requests.push(request)
  })
  context.on('response', (response) => {
    // A new document: the one before it is gone, and with it its requests, which get no event.
    const request = response.request()
    const frame = request.isNavigationRequest() ? frameOf(request) : undefined
    if (frame && !frame.parentFrame()) {
      for (const other of pending) {
        if (other !== request && frameOf(other)?.page() === frame.page()) pending.delete(other)
      }
    }
    if (response.status() >= 500) requests.push(request)
  })
}

/** The recorded requests one page made; a service worker's belong to no page. */
function failedRequestsOf(page: Page): Request[] {
  const recorded = failedRequests.get(page.context())
  if (!recorded) throw new Error('No requests were recorded for this page: open it after `setupE2e`.')
  return recorded.filter(request => !request.serviceWorker() && request.frame().page() === page)
}

/** Every problem the page reported, one line each, in the order of its kind. */
export async function browserProblems(page: Page, origin: string): Promise<string[]> {
  const [messages, errors] = await Promise.all([
    page.consoleMessages({ filter: 'all' }).catch(() => []),
    page.pageErrors({ filter: 'all' }).catch(() => []),
  ])
  const problems = new Set<string>()
  const consoleLines = await Promise.all(messages.map(message => consoleProblem(message)))
  // Vue's one-line summary repeats the detailed warnings; it says nothing more when each of them was
  // a same-address attribute (sameAddressMismatch), and stays when there is no detail at all.
  const details = consoleLines.filter(line => line?.startsWith('console.warning: [Vue warn]: Hydration'))
  const onlySameAddress = details.length > 0 && details.every(line => sameAddressMismatch(line!, origin))
  for (const line of consoleLines) {
    if (!line || (line.startsWith('console.warning: [Vue warn]: Hydration') && sameAddressMismatch(line, origin))) continue
    if (onlySameAddress && line.startsWith('console.error: Hydration completed but contains mismatches.')) continue
    problems.add(line)
  }
  for (const error of errors) problems.add(`pageerror: ${error.message}`)
  for (const request of failedRequestsOf(page)) {
    const problem = requestProblem(request, origin)
    if (problem) problems.add(problem)
  }
  return [...problems]
}

/**
 * A console error, or any message about hydration. Our production build logs only "Hydration
 * completed but contains mismatches." (an error); the e2e build adds Vue's detailed warning naming
 * the element (`debug.hydration` in nuxt.config.ts). Chrome's "Failed to load resource" errors are
 * left to `requestProblem`, which reports our server's 5xx and leaves expected 4xx answers alone.
 */
async function consoleProblem(message: ConsoleMessage): Promise<string | undefined> {
  const text = message.text()
  const hydration = /hydration/i.test(text)
  if (message.type() !== 'error' && !hydration) return undefined
  if (!hydration && text.startsWith('Failed to load resource:')) return undefined
  const { url, lineNumber } = message.location()
  return `console.${message.type()}: ${hydration ? await withElements(message, text) : text}${url ? ` (${url}:${lineNumber})` : ''}`
}

/**
 * The message with each logged element as its HTML (the first 300 characters): `text()` writes a
 * DOM node as `JSHandle@node`, which doesn't say which element didn't match.
 */
async function withElements(message: ConsoleMessage, text: string): Promise<string> {
  const args = message.args()
  if (!args.length) return text
  const parts = await Promise.all(args.map(arg => arg.evaluate((value) => {
    if (!(value instanceof Node)) return String(value)
    const html = value instanceof Element ? value.outerHTML : `${value.nodeName} ${JSON.stringify(value.textContent)}`
    return html.length > 300 ? `${html.slice(0, 300)}…` : html
  }).catch(() => arg.toString())))
  return parts.join(' ')
}

/**
 * A hydration attribute mismatch whose two values are the same address, such as an imported image:
 * Nuxt's server writes `/_nuxt/x.png` and its browser build `http://host/_nuxt/x.png` (both by
 * design, `renderBuiltUrl` in @nuxt/vite-builder 4.6.2). Deployed builds never compare attributes
 * (only with `debug.hydration`), and the browser loads the same file either way.
 */
function sameAddressMismatch(line: string, origin: string): boolean {
  const found = /Hydration attribute mismatch[\s\S]*rendered on server: ([\w:-]+)="([^"]*)"[\s\S]*expected on client: \1="([^"]*)"/.exec(line)
  if (!found) return false
  try {
    return new URL(found[2]!, origin).href === new URL(found[3]!, origin).href
  }
  catch {
    return false
  }
}

/**
 * A request to our own origin that failed or answered 5xx. Aborted requests are normal (a newer
 * query or a navigation replaced them); other sites' requests are left out.
 */
function requestProblem(request: Request, origin: string): string | undefined {
  const address = new URL(request.url())
  if (address.origin !== origin) return undefined
  const name = `${request.method()} ${address.pathname}${address.search}`
  const failure = request.failure()
  if (failure) return failure.errorText === 'net::ERR_ABORTED' ? undefined : `request failed: ${name} (${failure.errorText})`
  const status = request.existingResponse()?.status()
  return status !== undefined && status >= 500 ? `${name} → ${status}` : undefined
}
