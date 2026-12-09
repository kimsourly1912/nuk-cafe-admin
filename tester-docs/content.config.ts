import { defineCollection, defineContentConfig } from '@nuxt/content'
import { docsPageSchema } from './schema'

/**
 * The tester docs collection (D295): `content/**` at `/docs/**`. `tester-docs/tests/content.test.ts`
 * checks the front matter, the links, the sources and the rule and case IDs.
 */
export default defineContentConfig({
  collections: {
    docs: defineCollection({
      type: 'page',
      source: { include: '**/{*.md,.navigation.yml}', prefix: '/docs' },
      schema: docsPageSchema,
    }),
  },
})
