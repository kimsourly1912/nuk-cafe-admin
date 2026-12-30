<script setup lang="ts">
/**
 * The account's cafe request on Your cafes (D288): while it waits (with Withdraw), or after it was
 * rejected (with the platform team's message, or a fixed text). An approved request isn't shown:
 * its cafe is in the list.
 */
import type { MyCafeRequest } from '#shared/contracts/cafe-requests'
import { formatDate } from '~/utils/date-format'
import { useCafeRequestMutations } from '../composables/useCafeRequests'
import { MY_REQUEST_STATUS } from '~/utils/cafe-requests'
import { REJECTED_TEXT } from '../schemas/request-form'

const props = defineProps<{ request: MyCafeRequest }>()

const { withdraw } = useCafeRequestMutations()
const status = computed(() => MY_REQUEST_STATUS[props.request.status])
</script>

<template>
  <section
    aria-labelledby="cafe-request-title"
    class="space-y-3 rounded-lg border border-default p-3"
  >
    <div class="flex items-start gap-3">
      <span class="flex size-12 shrink-0 items-center justify-center rounded-lg bg-elevated">
        <UIcon
          :name="request.status === 'pending' ? 'i-lucide-hourglass' : 'i-lucide-circle-x'"
          class="size-6 text-muted"
        />
      </span>
      <div class="min-w-0 flex-1">
        <h2
          id="cafe-request-title"
          class="font-medium break-words text-highlighted"
        >
          {{ request.cafeName }}
        </h2>
        <p class="text-sm break-all text-muted">
          /c/{{ request.slug }}
        </p>
        <p class="text-sm text-muted">
          Submitted {{ formatDate(request.createdAt) }}
        </p>
      </div>
      <UBadge
        :label="status.label"
        :color="status.color"
        variant="subtle"
        class="shrink-0"
      />
    </div>
    <p
      v-if="request.status === 'pending'"
      class="text-sm text-muted"
    >
      Your request has been sent. We’ll email you when it’s reviewed. If approved, you can open your cafe here.
    </p>
    <p
      v-else
      class="text-sm break-words whitespace-pre-line text-default"
    >
      {{ request.message ?? REJECTED_TEXT }}
    </p>
    <UButton
      v-if="request.status === 'pending'"
      label="Withdraw request"
      icon="i-lucide-undo-2"
      color="neutral"
      variant="outline"
      :loading="withdraw.isPending(request.id)"
      block
      @click="withdraw.execute(request)"
    />
  </section>
</template>
