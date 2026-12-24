<script setup lang="ts">
/**
 * Says how many scheduled posts were written before the promotion's last change, and leads to them.
 * A caption is the admin's own words and is never rewritten (D164): only they can tell whether it's
 * still true. Worked out from the posts, so it also shows after a reload or to another admin.
 */
import type { Promotion } from '#shared/contracts/menu-promotions'
import { usePromotionPosts } from '../composables/usePromotionPosts'
import { writtenBefore } from '../schemas/post-form'

const props = defineProps<{ promotion: Promotion }>()

const { data: posts } = usePromotionPosts(props.promotion.id)
const waiting = computed(() => writtenBefore(posts.value ?? [], props.promotion.updatedAt, new Date()).length)

function showPosts() {
  const heading = document.getElementById('promotion-posts')
  heading?.scrollIntoView({ block: 'start' })
  heading?.focus({ preventScroll: true })
}
</script>

<template>
  <UAlert
    v-if="waiting"
    color="warning"
    variant="subtle"
    icon="i-lucide-send"
    :title="`${pluralize(waiting, ['scheduled post was', 'scheduled posts were'])} written before the last change`"
    description="Their words stay as they were written. Check they are still true, and cancel any that aren't."
    :actions="[{ label: 'See the posts', color: 'neutral', variant: 'outline', onClick: showPosts }]"
  />
</template>
