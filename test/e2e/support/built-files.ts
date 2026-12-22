import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** The build the e2e server runs: Nuxt's own list of the browser file each source file became. */
const PRECOMPUTED = fileURLToPath(new URL('../../../.output/server/chunks/virtual/precomputed.mjs', import.meta.url))

/** The browser file a page or layout was built into: `builtFile('layouts/counter.vue')` → `/_nuxt/8y9y5Lmb.js`. */
export function builtFile(source: string): string {
  const start = `"${source}":{file:"`
  const list = readFileSync(PRECOMPUTED, 'utf8')
  const at = list.indexOf(start)
  if (at < 0) throw new Error(`${source} is not in the build's list of files (${PRECOMPUTED})`)
  const from = at + start.length
  return `/_nuxt/${list.slice(from, list.indexOf('"', from))}`
}

/** The same for a file that several dynamic imports share: the build lists it by its name only. */
export function builtChunk(name: string): string {
  const file = new RegExp(`file:"([^"]+)",name:"${name}"`).exec(readFileSync(PRECOMPUTED, 'utf8'))?.[1]
  if (!file) throw new Error(`No file named ${name} in the build's list of files (${PRECOMPUTED})`)
  return `/_nuxt/${file}`
}
