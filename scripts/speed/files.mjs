// The built files a page downloads, shared by `page-weight.mjs` and `speed.mjs` (D253).
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

/** A built file's gzip size (level 9); `undefined` when the served build isn't the one in `publicDir`. */
export function gzipOf(publicDir, path) {
  const file = join(publicDir, path)
  return existsSync(file) ? gzipSync(readFileSync(file), { level: 9 }).length : undefined
}

/**
 * Collects the scripts and stylesheets a tab loads from now on: `needed` to show the page, apart
 * from `prefetched` (`Sec-Purpose: prefetch`: Nuxt's idle hints for other pages). Call `settle()`
 * before reading them.
 */
export function trackFiles(tab, origin) {
  const needed = new Set()
  const prefetched = new Set()
  tab.on('request', async (request) => {
    const address = new URL(request.url())
    if (address.origin !== origin || !/\.(?:js|css)$/.test(address.pathname)) return
    const purpose = (await request.allHeaders().catch(() => ({})))['sec-purpose'] ?? ''
    ;(purpose.includes('prefetch') ? prefetched : needed).add(address.pathname)
  })
  return {
    needed,
    prefetched,
    settle() {
      for (const file of needed) prefetched.delete(file)
    },
  }
}
