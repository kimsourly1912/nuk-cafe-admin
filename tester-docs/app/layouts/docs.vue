<script setup lang="ts">
/**
 * The docs' shell (D295, D301): Nuxt UI's documentation layout, arranged like the Nuxt docs.
 *
 * - Expanded (≥ lg): the header's first row holds the name, search (Ctrl/⌘+K) and colour mode; its
 *   second row the section tabs. The left column lists only the current section's pages, the right
 *   column the page's contents.
 * - Compact and medium: one header row; its menu holds the section tabs, then the current section's
 *   pages. The page's contents fold into "On this page" above it (UContentToc).
 *
 * The second row makes the header taller from lg, so `--ui-header-height` (Nuxt UI's theme variable,
 * which the sticky left column and contents use) grows with it here: 4rem row + 3rem tabs.
 * No session and no cafe: the docs are global.
 */
import type { NavigationMenuItem } from '@nuxt/ui'

const route = useRoute()

const { data: navigation } = await useAsyncData('tester-docs:navigation', () => queryCollectionNavigation('docs'))
const { data: pageSections } = useLazyAsyncData('tester-docs:search', () => queryCollectionSearchSections('docs'), { server: false })
// The Terms page draws its entries from the terms collection (D303), so search gets them here.
const { terms } = useDocsTerms()
const files = computed(() => [
  ...(pageSections.value ?? []),
  ...terms.value.map(term => ({ id: termPath(term.id), title: term.title, titles: ['Terms'], level: 2, content: `${term.what} ${term.why} ${term.example}` })),
])

const tree = computed(() => docsTree(navigation.value))
const sections = computed(() => docsSections(tree.value))
const current = computed(() => currentDocsSection(sections.value, route.path))

const tabs = computed<NavigationMenuItem[]>(() => sections.value.map(section => ({
  label: section.title,
  icon: section.icon,
  to: section.to,
  active: section.path === current.value?.path,
})))
</script>

<template>
  <div class="[--ui-container:96rem] lg:[--ui-header-height:--spacing(28)]">
    <!-- Wider than Nuxt UI's 80rem container: the docs' code blocks and diagrams need the room. -->
    <UHeader
      title="Angder docs"
      to="/docs"
      :ui="{ container: 'h-16' }"
    >
      <template #right>
        <UContentSearchButton
          :collapsed="false"
          class="max-sm:hidden"
        />
        <UContentSearchButton class="sm:hidden" />
        <UColorModeButton />
      </template>

      <template #bottom>
        <div class="hidden border-t border-default lg:block">
          <UContainer>
            <UNavigationMenu
              :items="tabs"
              highlight
              class="-mx-2.5 h-12"
              aria-label="Docs sections"
            />
          </UContainer>
        </div>
      </template>

      <template #body>
        <UNavigationMenu
          :items="tabs"
          orientation="vertical"
          class="-mx-2.5"
          aria-label="Docs sections"
        />

        <template v-if="current?.children.length">
          <USeparator class="my-4" />
          <UContentNavigation
            :navigation="current.children"
            :collapsible="false"
            highlight
          />
        </template>
      </template>
    </UHeader>

    <UMain>
      <UContainer>
        <!-- The pages are no longer updated with the app (D320). -->
        <UAlert
          color="warning"
          variant="subtle"
          title="These pages are frozen since 2026-12-25 and may not match the app."
          class="mt-4"
        />

        <UPage>
          <template #left>
            <UPageAside>
              <UContentNavigation
                v-if="current"
                :navigation="current.children"
                :collapsible="false"
                highlight
              />
            </UPageAside>
          </template>

          <slot />
        </UPage>
      </UContainer>
    </UMain>

    <ClientOnly>
      <UContentSearch
        :files="files"
        :navigation="tree"
        :fuse="{ resultLimit: 30 }"
      />
    </ClientOnly>
  </div>
</template>
