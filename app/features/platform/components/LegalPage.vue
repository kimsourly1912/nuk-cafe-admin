<script setup lang="ts">
/**
 * The platform's Terms and Privacy pages: one text from `../content`, in the same header and footer
 * as the home page. Public, the same for everyone, no data read.
 */
import type { LegalDocument } from '../content/legal'
import LegalSentence from './LegalSentence.vue'
import SiteFrame from './SiteFrame.vue'

defineProps<{ document: LegalDocument }>()
</script>

<template>
  <SiteFrame>
    <UContainer class="py-6">
      <article class="mx-auto max-w-2xl space-y-6">
        <header class="space-y-1">
          <h1 class="text-3xl font-semibold text-highlighted max-sm:text-2xl">
            {{ document.title }}
          </h1>
          <p class="text-sm text-muted">
            Last updated: {{ document.updated }}
          </p>
        </header>
        <section
          v-for="section in document.sections"
          :key="section.heading"
          class="space-y-3"
        >
          <h2 class="font-semibold text-highlighted">
            {{ section.heading }}
          </h2>
          <template
            v-for="(block, index) in section.blocks"
            :key="index"
          >
            <p v-if="block.type === 'text'">
              <LegalSentence :value="block.text" />
            </p>
            <ul
              v-else-if="block.type === 'list'"
              class="list-disc space-y-2 ps-5"
            >
              <li
                v-for="(item, itemIndex) in block.items"
                :key="itemIndex"
              >
                <LegalSentence :value="item" />
              </li>
            </ul>
            <!-- Two columns of words: they wrap at every width, so a phone never scrolls sideways. -->
            <table
              v-else
              class="w-full table-fixed border-y border-default text-start text-sm"
            >
              <thead class="bg-elevated/50 text-highlighted">
                <tr>
                  <th
                    scope="col"
                    class="w-1/3 p-3 text-start font-semibold"
                  >
                    {{ block.head[0] }}
                  </th>
                  <th
                    scope="col"
                    class="p-3 text-start font-semibold"
                  >
                    {{ block.head[1] }}
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-default">
                <tr
                  v-for="row in block.rows"
                  :key="row[0]"
                >
                  <th
                    scope="row"
                    class="p-3 text-start align-top font-medium text-highlighted"
                  >
                    {{ row[0] }}
                  </th>
                  <td class="p-3 align-top">
                    {{ row[1] }}
                  </td>
                </tr>
              </tbody>
            </table>
          </template>
        </section>
      </article>
    </UContainer>
  </SiteFrame>
</template>
