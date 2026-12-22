// What a page needs on a first visit (D253): the scripts and stylesheets the browser loads to show
// it, with their gzip size computed from the built files, apart from what it only prefetches when
// idle (`Sec-Purpose: prefetch`: Nuxt's hints for other pages). A plain request count mixes the two.
//
// Run against a production build of this checkout, served locally with data (the menu needs a cafe):
//   node .output/server/index.mjs            # after `pnpm build` or `pnpm analyze`
//   node scripts/page-weight.mjs http://localhost:3000 /c/nuk:390 /c/nuk:1440 /sign-in:390
// Chrome: the installed Google Chrome, or E2E_BROWSER_PATH (the same variable as the e2e suite).
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { gzipOf, trackFiles } from './speed/files.mjs'

const [origin, ...pages] = process.argv.slice(2)
if (!origin || !pages.length) {
  console.error('Usage: node scripts/page-weight.mjs <origin> <path>:<width> [<path>:<width> …]')
  process.exit(1)
}
const PUBLIC = join(process.cwd(), '.output', 'public')
const kb = bytes => `${(bytes / 1024).toFixed(1)} kB`

const browser = await chromium.launch(process.env.E2E_BROWSER_PATH ? { executablePath: process.env.E2E_BROWSER_PATH } : { channel: 'chrome' })
let missing = 0
for (const page of pages) {
  const [path, width = '390'] = page.split(':')
  const context = await browser.newContext({ viewport: { width: Number(width), height: Number(width) < 640 ? 844 : 900 } })
  const tab = await context.newPage()
  const files = trackFiles(tab, origin)
  await tab.goto(`${origin}${path}`, { waitUntil: 'networkidle' })
  files.settle()
  const { needed, prefetched } = files

  const sizes = [...needed].map(file => ({ file, gzip: gzipOf(PUBLIC, file) }))
  missing += sizes.filter(size => size.gzip === undefined).length
  const sum = (list, ext) => list.filter(size => size.file.endsWith(ext)).reduce((total, size) => total + (size.gzip ?? 0), 0)
  const js = sizes.filter(size => size.file.endsWith('.js'))
  const prefetchGzip = [...prefetched].reduce((total, file) => total + (gzipOf(PUBLIC, file) ?? 0), 0)
  console.log(`\n${path} at ${width}px: needs JS ${js.length} files ${kb(sum(sizes, '.js'))}, CSS ${kb(sum(sizes, '.css'))} (gzip); prefetches ${prefetched.size} files ${kb(prefetchGzip)} when idle`)
  for (const size of js.sort((a, b) => (b.gzip ?? 0) - (a.gzip ?? 0)).slice(0, 6)) console.log(`  ${kb(size.gzip ?? 0).padStart(9)}  ${size.file}`)
  await context.close()
}
await browser.close()
if (missing) console.error(`\n${missing} file(s) weren't in .output/public: the server isn't serving this checkout's build.`)
