<script setup lang="ts">
/**
 * One cafe request in the platform console (`/platform/requests/:id`, D288): the cafe asked for,
 * who asked (their account and the cafes they own already), how to reach them, and, while it
 * waits, Edit, Approve (the cafe is created with them as its owner) and Reject. A super admin never
 * decides their own request. A decided request shows who decided, when, and what was said.
 */
import { formatPhone } from '#shared/contracts/phone'
import { accountPath } from '../composables/useAccounts'
import { cafePath } from '../composables/useCafes'
import { REQUESTS_PATH, useCafeRequest, useCafeRequestMutations } from '../composables/useCafeRequests'
import { usePlatformSession } from '../composables/usePlatformSession'
import { applicantLabel, REQUEST_STATUS } from '../schemas/request'
import CafeRequestEditModal from './CafeRequestEditModal.vue'
import CafeRequestRejectModal from './CafeRequestRejectModal.vue'

const props = defineProps<{ id: string }>()

const { data: request, loading, error, refresh } = useCafeRequest(props.id)
const { approve, isBusy } = useCafeRequestMutations()
const busy = computed(() => isBusy(props.id))
const notFound = computed(() => error.value?.status === 404)
const { user } = usePlatformSession()
const own = computed(() => request.value?.applicant.id === user.value?.userId)
const pending = computed(() => request.value?.status === 'pending')
/** Why Approve is off, if it is. */
const approveBlocked = computed(() => {
  if (!request.value) return undefined
  if (own.value) return 'You can\'t decide your own request. Ask another super admin.'
  if (!request.value.applicantEligible) return 'This account can\'t own a cafe now (banned, or no longer a registered account).'
  if (request.value.slugAvailable === false) return 'Another cafe has, or had, this address. Edit the request to choose another.'
  return undefined
})

const overlay = useOverlay()
const editModal = overlay.create(CafeRequestEditModal)
const rejectModal = overlay.create(CafeRequestRejectModal)

async function approveRequest() {
  if (!request.value) return
  const result = await approve.execute(request.value)
  if (result.ok) await navigateTo(cafePath(result.data.tenant.id))
}

const status = computed(() => request.value && REQUEST_STATUS[request.value.status])
</script>

<template>
  <UDashboardPanel
    id="cafe-request"
    class="page-narrow"
  >
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UDashboardSidebarCollapse />
          <UButton
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="ghost"
            :to="REQUESTS_PATH"
            aria-label="Back to Requests"
            class="lg:hidden"
          />
        </template>
        <template #title>
          <UBreadcrumb
            :items="[{ label: 'Requests', to: REQUESTS_PATH }, { label: request?.cafeName ?? 'Request' }]"
            class="hidden min-w-0 lg:flex"
          />
          <span class="truncate lg:hidden">{{ request?.cafeName ?? 'Request' }}</span>
          <UBadge
            v-if="status"
            :color="status.color"
            variant="subtle"
            class="ms-2"
          >
            {{ status.label }}
          </UBadge>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div
        v-if="notFound"
        class="flex flex-col items-center gap-2 py-10 text-center"
      >
        <UIcon
          name="i-lucide-search-x"
          class="size-10 text-dimmed"
        />
        <p class="font-medium text-highlighted">
          This request doesn't exist
        </p>
        <p class="text-sm text-muted">
          The link may be wrong.
        </p>
        <UButton
          label="Back to Requests"
          :to="REQUESTS_PATH"
          color="neutral"
          variant="outline"
          class="mt-2"
        />
      </div>

      <ApiErrorAlert
        v-else-if="error"
        :error="error"
        title="Could not load the request"
        @retry="refresh()"
      />

      <ListSkeleton
        v-else-if="loading || !request"
        label="Loading the request…"
        variant="row"
      />

      <div
        v-else
        class="space-y-6"
      >
        <UCard
          v-if="pending"
          variant="subtle"
        >
          <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p class="text-sm text-muted">
              {{ approveBlocked ?? 'Approving creates the cafe with its first branch, makes the applicant its owner and emails them.' }}
            </p>
            <div class="flex shrink-0 flex-wrap gap-2">
              <UButton
                label="Edit"
                icon="i-lucide-pencil"
                color="neutral"
                variant="outline"
                :disabled="busy || own"
                @click="editModal.open({ request })"
              />
              <UButton
                label="Reject"
                icon="i-lucide-x"
                color="error"
                variant="outline"
                :disabled="busy || own"
                @click="rejectModal.open({ request })"
              />
              <UButton
                label="Approve"
                icon="i-lucide-check"
                :loading="approve.isPending(request.id)"
                :disabled="busy || !!approveBlocked"
                @click="approveRequest()"
              />
            </div>
          </div>
        </UCard>

        <UCard variant="outline">
          <template #header>
            <h2 class="font-semibold text-highlighted">
              The cafe
            </h2>
          </template>
          <dl class="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt class="text-muted">
                Name
              </dt>
              <dd class="font-medium break-words text-highlighted">
                {{ request.cafeName }}
              </dd>
            </div>
            <div>
              <dt class="text-muted">
                Web address
              </dt>
              <dd class="break-all text-highlighted">
                /c/{{ request.slug }}
                <UBadge
                  v-if="request.slugAvailable === false"
                  color="error"
                  variant="subtle"
                  size="sm"
                  class="ms-1"
                >
                  Taken
                </UBadge>
              </dd>
            </div>
            <div>
              <dt class="text-muted">
                First branch
              </dt>
              <dd class="break-words text-highlighted">
                {{ request.branchName }}
              </dd>
            </div>
            <div>
              <dt class="text-muted">
                Time zone
              </dt>
              <dd class="text-highlighted">
                {{ request.timezone }}
              </dd>
            </div>
          </dl>
          <p
            v-if="request.cafe"
            class="mt-4 text-sm"
          >
            Created as
            <ULink
              :to="cafePath(request.cafe.id)"
              class="font-medium text-primary underline"
            >
              {{ request.cafe.name }}
            </ULink>
            <span class="text-muted"> (/c/{{ request.cafe.slug }})</span>
          </p>
        </UCard>

        <UCard variant="outline">
          <template #header>
            <div class="flex items-center justify-between gap-2">
              <h2 class="font-semibold text-highlighted">
                Asked by
              </h2>
              <UButton
                label="Open account"
                icon="i-lucide-user"
                color="neutral"
                variant="outline"
                size="sm"
                :to="accountPath(request.applicant.id)"
              />
            </div>
          </template>
          <div class="space-y-3 text-sm">
            <p class="font-medium break-words text-highlighted">
              {{ applicantLabel(request.applicant) }}
            </p>
            <UAlert
              v-if="!request.applicantEligible"
              color="warning"
              variant="subtle"
              icon="i-lucide-user-x"
              title="This account can't own a cafe now"
              description="It's banned, or no longer a registered account."
            />
            <p class="text-muted">
              {{ request.applicantCafes.length ? `Owns ${request.applicantCafes.map(cafe => cafe.name).join(', ')}` : 'Owns no cafe yet' }}
            </p>
            <dl class="grid gap-3 sm:grid-cols-2">
              <div>
                <dt class="text-muted">
                  Phone
                </dt>
                <dd class="text-highlighted">
                  <a
                    v-if="request.contactPhone"
                    :href="`tel:${request.contactPhone}`"
                    class="text-primary underline"
                  >{{ formatPhone(request.contactPhone) }}</a>
                  <span v-else>Not given</span>
                </dd>
              </div>
              <div>
                <dt class="text-muted">
                  Asked
                </dt>
                <dd class="text-highlighted">
                  {{ formatDateTime(request.createdAt) }}
                </dd>
              </div>
            </dl>
            <div v-if="request.note">
              <p class="text-muted">
                Note
              </p>
              <p class="break-words whitespace-pre-line text-default">
                {{ request.note }}
              </p>
            </div>
          </div>
        </UCard>

        <UCard
          v-if="request.decidedAt"
          variant="outline"
        >
          <template #header>
            <h2 class="font-semibold text-highlighted">
              Decision
            </h2>
          </template>
          <div class="space-y-3 text-sm">
            <p class="text-default">
              {{ status?.label }} by {{ request.decidedBy ? applicantLabel(request.decidedBy) : 'the platform team' }}, {{ formatDateTime(request.decidedAt) }}
            </p>
            <div v-if="request.decisionReason">
              <p class="text-muted">
                Reason (platform team only)
              </p>
              <p class="break-words whitespace-pre-line text-default">
                {{ request.decisionReason }}
              </p>
            </div>
            <div v-if="request.status === 'rejected'">
              <p class="text-muted">
                Message to the applicant
              </p>
              <p class="break-words whitespace-pre-line text-default">
                {{ request.applicantMessage ?? 'None: they read the standard text.' }}
              </p>
            </div>
          </div>
        </UCard>

        <p
          v-else-if="request.status === 'withdrawn'"
          class="text-sm text-muted"
        >
          The applicant withdrew this request.
        </p>
      </div>
    </template>
  </UDashboardPanel>
</template>
