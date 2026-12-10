import * as v from 'valibot'

/**
 * A tester docs page's own front matter (D295), beside Nuxt Content's `title` and `description`.
 * Every page states how far it can be trusted:
 * - `status`: `reviewed` once the owner has confirmed its business rules; `draft` until then.
 * - `verifiedOn`, `verifiedCommit`: when and against which commit its facts were checked in the code.
 * - `sources`: where its facts come from: repository paths, or decisions (`D45`).
 */
const slug = v.pipe(v.string(), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/))
const line = v.pipe(v.string(), v.nonEmpty())

/**
 * A flow page's map (D304): the picture at the top of the page, one box per step of its
 * `::steps` block, in that block's order. The steps' text stays in the Markdown; a box opens it.
 * `tester-docs/tests/content.test.ts` checks the map against the page (titles, failures, ids).
 */
export const docsFlowMapSchema = v.object({
  /** The map's columns, left to right: who or what does the steps. `kind` picks the icon and colour. */
  lanes: v.pipe(v.array(v.object({ id: slug, label: line, kind: v.picklist(['person', 'phone', 'server', 'database', 'service']) })), v.minLength(2)),
  /** Parts of the flow the reader can show alone (Table QR: adding a table, the scan, later). */
  phases: v.pipe(v.array(v.object({ id: slug, label: line })), v.minLength(1)),
  /** The flow's pictures in `tester-docs/app/flow-art/`, when it has them. */
  art: v.optional(slug),
  steps: v.pipe(v.array(v.object({
    /** Names the step for the pictures; never shown. */
    id: slug,
    /** The step's `###` heading, exactly. */
    title: line,
    lane: slug,
    phase: slug,
    /** The status code of the step's "If it fails here", drawn as a red branch. */
    fails: v.optional(v.pipe(v.string(), v.regex(/^\d{3}$/))),
    /**
     * Beside the step on its row: a request coming in from another column (`call`), the answer
     * going back to it (`reply`), or what the step reads or writes there (`data`). `text` says it in
     * words (who does what, where); `detail`, under it in code type, is the exact request or rows.
     */
    notes: v.optional(v.array(v.object({ lane: slug, kind: v.picklist(['call', 'reply', 'data']), text: line, detail: v.optional(line) }))),
  })), v.minLength(1)),
})

export const docsPageSchema = v.object({
  status: v.picklist(['draft', 'reviewed']),
  verifiedOn: v.pipe(v.string(), v.isoDate()),
  verifiedCommit: v.pipe(v.string(), v.regex(/^[0-9a-f]{7,40}$/)),
  sources: v.array(v.pipe(v.string(), v.nonEmpty())),
  flowMap: v.optional(docsFlowMapSchema),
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
