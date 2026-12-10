import * as v from 'valibot'

/**
 * A tester docs page's own front matter (D295), beside Nuxt Content's `title` and `description`.
 * Every page states how far it can be trusted:
 * - `status`: `reviewed` once the owner has confirmed its business rules; `draft` until then.
 * - `verifiedOn`, `verifiedCommit`: when and against which commit its facts were checked in the code.
 * - `sources`: where its facts come from: repository paths, or decisions (`D45`).
 */
export const docsPageSchema = v.object({
  status: v.picklist(['draft', 'reviewed']),
  verifiedOn: v.pipe(v.string(), v.isoDate()),
  verifiedCommit: v.pipe(v.string(), v.regex(/^[0-9a-f]{7,40}$/)),
  sources: v.array(v.pipe(v.string(), v.nonEmpty())),
})

/**
 * A technical word the docs explain (D303), one file per term in `content/terms/`: the file name is
 * its id (`hash-sha-256` → `/docs/concepts/terms#hash-sha-256`). Plain sentences; `code` in backticks.
 * The Terms page, the term cards on flow pages and the popover on a step's terms all read these.
 */
export const docsTermSchema = v.object({
  title: v.pipe(v.string(), v.nonEmpty()),
  /** What it is, in one or two plain sentences. */
  what: v.pipe(v.string(), v.nonEmpty()),
  /** Why the app needs it. */
  why: v.pipe(v.string(), v.nonEmpty()),
  /** A small example from NUK Cafe. */
  example: v.pipe(v.string(), v.nonEmpty()),
})
