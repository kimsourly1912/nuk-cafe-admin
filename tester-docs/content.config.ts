import { defineCollection, defineContentConfig } from '@nuxt/content'
import { docsPageSchema, docsTermSchema } from './schema'

/**
 * The tester docs collection (D295): `content/**` at `/docs/**`. `tester-docs/tests/content.test.ts`
 * checks the front matter, the links between pages and the rule and case IDs. `terms` holds the
 * technical words the pages explain, one YAML file each (D303); the test checks every term a page
 * names exists.
 */
export default defineContentConfig({
  collections: {
    docs: defineCollection({
      type: 'page',
      source: { include: '**/{*.md,.navigation.yml}', prefix: '/docs' },
      schema: docsPageSchema,
    }),
    terms: defineCollection({
      type: 'data',
      source: 'terms/*.yml',
      schema: docsTermSchema,
    }),
  },
})
