<script setup lang="ts">
/**
 * One tester docs page (D295): the Markdown at this address, its trust line (status, checked on,
 * commit), its table of contents and the previous and next pages.
 */
import type { ContentNavigationItem } from '@nuxt/content'
import { findPageHeadline } from '@nuxt/content/utils'
import { DocsPre, DocsTerm, DocsTermCard, DocsTermList } from '#components'

definePageMeta({ layout: 'docs' })

/**
 * Only on these pages: a `mermaid` code block draws as a diagram (DocsPre), and the terms
 * components (D303): `:docs-term` (a popover in a step), `::docs-term-card` and `::docs-term-list`.
 */
const proseComponents = { 'pre': DocsPre, 'docs-term': DocsTerm, 'docs-term-card': DocsTermCard, 'docs-term-list': DocsTermList }

// The app's first middleware already drops a trailing slash (D208), so the path is the page's own.
// Each docs address renders a new instance of this page (NuxtPage keys it by path).
const path = useRoute().path

const { data: page } = await useAsyncData(`tester-docs:page:${path}`, () => queryCollection('docs').path(path).first())
const { data: surround } = await useAsyncData(`tester-docs:surround:${path}`, () => queryCollectionItemSurroundings('docs', path, { fields: ['description'] }))

// The app's error page, not a thrown error: in a browser-only page that would also reach the
// errors plugin as an unexpected crash (a toast and a client error report).
if (!page.value) showError({ status: 404, statusText: 'Page not found' })

// Above the title, where the page sits: its section, or the group inside Screens (Admin…). The
// layout loads the tree under this key.
const { data: navigation } = useNuxtData<ContentNavigationItem[]>('tester-docs:navigation')
const headline = computed(() => findPageHeadline(docsTree(navigation.value), path))

useHead({ title: () => (page.value ? `${page.value.title} · Angder docs` : 'Angder docs') })
</script>

<template>
  <UPage v-if="page">
    <UPageHeader
      :title="page.title"
      :headline="headline"
      :description="page.description"
    >
      <template #links>
        <UBadge
          :label="page.status === 'reviewed' ? 'Reviewed by the owner' : 'Draft: rules not reviewed yet'"
          :color="page.status === 'reviewed' ? 'success' : 'warning'"
          variant="subtle"
        />
      </template>
    </UPageHeader>

    <UPageBody>
      <p class="text-sm text-muted">
        Checked against the code on {{ page.verifiedOn }} at commit <code>{{ page.verifiedCommit }}</code>.
      </p>

      <ContentRenderer
        :value="page"
        :components="proseComponents"
      />

      <USeparator v-if="surround?.some(Boolean)" />
      <UContentSurround :surround="surround ?? []" />
    </UPageBody>

    <template
      v-if="page.body?.toc?.links?.length"
      #right
    >
      <UContentToc :links="page.body.toc.links" />
    </template>
  </UPage>
</template>
