<script setup lang="ts">
/**
 * The tester docs' shell (D295): Nuxt UI's documentation layout. A header with search (Ctrl/⌘+K)
 * and the colour mode, the page tree on the left. No session and no cafe: the docs are global.
 */
const { data: navigation } = await useAsyncData('tester-docs:navigation', () => queryCollectionNavigation('docs'))
const { data: files } = useLazyAsyncData('tester-docs:search', () => queryCollectionSearchSections('docs'), { server: false })

/** The tree below `/docs`: the collection's root is the Start page, its folders the sections. */
const sections = computed(() => navigation.value?.find(item => item.path === '/docs')?.children ?? navigation.value ?? [])
</script>

<template>
  <div>
    <UHeader
      title="Angder tester docs"
      to="/docs"
    >
      <template #right>
        <UContentSearchButton :collapsed="false" />
        <UColorModeButton />
      </template>

      <template #body>
        <UContentNavigation
          :navigation="sections"
          highlight
        />
      </template>
    </UHeader>

    <UMain>
      <UContainer>
        <UPage>
          <template #left>
            <UPageAside>
              <UContentNavigation
                :navigation="sections"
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
        :files="files ?? []"
        :navigation="sections"
        :fuse="{ resultLimit: 30 }"
      />
    </ClientOnly>
  </div>
</template>
