import type { BranchPause, PauseBranchInput } from '#shared/contracts/branches'

/**
 * The branch's pause of online orders (D199): read by everyone at the counter (the header's badge,
 * the queue's banner), set by managers and owners (the server checks `branch: ['pause']`). The
 * queue refreshes it with each refresh of the board, so another tablet's pause shows within 10
 * seconds.
 */
export function useBranchPause(branchId: MaybeRefOrGetter<string>) {
  const query = useApiQuery(() => `counter:pause:${toValue(branchId)}`, request => apiClient.counter.pause.get({ branchId: toValue(branchId) }, request), { server: false })
  const pausedUntil = computed(() => query.data.value?.pausedUntil ?? null)

  const pause = useMutation(
    (input: PauseBranchInput) => apiClient.counter.pause.pause({ ...input, branchId: toValue(branchId) }),
    {
      id: 'counter:pause',
      key: () => toValue(branchId),
      lock: () => `branch-pause:${toValue(branchId)}`,
      successMessage: (saved: BranchPause) => `Online orders paused until ${saved.pausedUntil ? formatTime(saved.pausedUntil) : 'later'}`,
      errorMessage: 'Could not pause online orders',
      onSuccess: (saved: BranchPause) => {
        query.data.value = saved
      },
      invalidate: ['counter'],
    },
  )

  // Takes the branch, so its pending state can be read per branch (`isPending(branchId)`).
  const resume = useMutation(
    (input: { branchId: string, expectedUntil: string }) => apiClient.counter.pause.resume(input),
    {
      id: 'counter:resume',
      key: input => input.branchId,
      lock: input => `branch-pause:${input.branchId}`,
      onError: () => { void query.refresh() },
      successMessage: 'Online orders are on again',
      errorMessage: 'Could not resume online orders',
      onSuccess: (saved: BranchPause) => {
        query.data.value = saved
      },
      invalidate: ['counter'],
    },
  )

  function resumeCurrent(id: string) {
    const current = query.data.value
    if (current?.branchId === id && current.pausedUntil) {
      return resume.execute({ branchId: id, expectedUntil: current.pausedUntil })
    }
  }

  return { query, pausedUntil, pause, resume: { isPending: resume.isPending, execute: resumeCurrent } }
}
