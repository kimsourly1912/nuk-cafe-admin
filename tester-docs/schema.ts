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
