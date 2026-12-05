import type { BakongTokenInput, KhqrCheckAgain, KhqrReview, KhqrSettings, KhqrSettingsInput, RecordKhqrReturnInput, RemoveBakongTokenInput, SetExchangeRateInput } from '#shared/contracts/orders'
import { reviewOrderNumber } from '../utils/khqr-review'

/** The riel rate in force and its history (`/api/admin/exchange-rates`, D101). */
export function useExchangeRates() {
  return useApiQuery('exchange-rates:all', request => apiClient.admin.exchangeRates.get(undefined, request))
}

export function useExchangeRateMutations() {
  const set = useMutation(
    (input: SetExchangeRateInput) => apiClient.admin.exchangeRates.set(input),
    {
      id: 'exchange-rates:set',
      lock: () => 'exchange-rate',
      successMessage: (_, input) => `Riel rate set to ${formatRiel(input.khrPerUsd)} per $1`,
      errorMessage: 'Could not save the riel rate',
      // The counter's queue carries the rate.
      invalidate: ['exchange-rates', 'counter'],
    },
  )
  return { set }
}

/** KHQR at the counter (`/api/admin/khqr`, step 10.15, D130): the receiving Bakong account. */
export function useKhqrSettings() {
  return useApiQuery('exchange-rates:khqr', request => apiClient.admin.khqr.get(undefined, request))
}

export function useKhqrSettingsMutations() {
  const save = useMutation(
    (input: KhqrSettingsInput) => apiClient.admin.khqr.save(input),
    {
      id: 'exchange-rates:khqr',
      lock: () => 'khqr-settings',
      successMessage: (settings: KhqrSettings) => (settings.enabled ? 'KHQR settings saved: the counter shows a QR for each order' : 'KHQR settings saved: KHQR at the counter is off'),
      errorMessage: 'Could not save the KHQR settings',
      // The counter's queue says whether KHQR is on.
      invalidate: ['exchange-rates', 'counter'],
    },
  )
  // The cafe's Bakong token (T2d, D148): sent once, never answered back.
  const saveToken = useMutation(
    (input: BakongTokenInput) => apiClient.admin.khqr.saveToken(input),
    {
      id: 'exchange-rates:bakong-token',
      lock: () => 'bakong-token',
      successMessage: (_, input) => (input.version ? 'Bakong token replaced' : 'Bakong token saved: the counter checks KHQR payments with Bakong'),
      errorMessage: 'Could not save the Bakong token',
      // The counter's queue says whether its check is on.
      invalidate: ['exchange-rates', 'counter'],
    },
  )
  const removeToken = useMutation(
    (input: RemoveBakongTokenInput) => apiClient.admin.khqr.removeToken({ version: input.version }),
    {
      id: 'exchange-rates:bakong-token-remove',
      lock: () => 'bakong-token',
      confirm: () => ({
        title: 'Remove the Bakong token?',
        description: 'The counter stops checking KHQR payments with Bakong: cashiers confirm each one by hand until a token is saved again.',
        confirmLabel: 'Remove token',
        danger: true,
      }),
      successMessage: 'Bakong token removed: cashiers confirm KHQR payments by hand',
      errorMessage: 'Could not remove the Bakong token',
      invalidate: ['exchange-rates', 'counter'],
    },
  )
  return { save, saveToken, removeToken }
}

/** Whether this cafe's token gets an answer from Bakong (10.15b D131, D148). Changes nothing. */
export function testBakongConnection() {
  return apiClient.admin.khqr.test()
}

/**
 * KHQR payments an order couldn't take (D266), for the cafe's owners (`payment:review`): only
 * call it when `can('payment:review')`, the server refuses everyone else.
 */
export function useKhqrReviews() {
  return useApiQuery('exchange-rates:khqr-reviews', request => apiClient.admin.khqr.reviews.list(undefined, request))
}

/**
 * Check again (D298): the owner sends unchecked QRs back to the server's check. A second press
 * while they wait queues nothing, so it needs no key; the answer says what happened.
 */
export function useCheckKhqrAgain() {
  return useMutation(
    () => apiClient.admin.khqr.reviews.checkAgain(),
    {
      id: 'exchange-rates:khqr-check-again',
      successMessage: (result: KhqrCheckAgain) => (result.queued
        ? `Checking ${result.queued} QR${result.queued === 1 ? '' : 's'} with Bakong again`
        : 'Earlier QRs are still being checked'),
      errorMessage: 'Could not check again',
      invalidate: ['exchange-rates'],
    },
  )
}

export interface RecordKhqrReturnRequest {
  review: KhqrReview
  body: RecordKhqrReturnInput
  /** One per request: a retry of the same one never records the return twice. */
  idempotencyKey: string
}

/** The owner records how a case's money went back (D266). Records only: nothing is sent. */
export function useRecordKhqrReturn() {
  return useMutation(
    (input: RecordKhqrReturnRequest) => apiClient.admin.khqr.reviews.recordReturn(
      { reviewId: input.review.id, ...input.body },
      { idempotencyKey: input.idempotencyKey },
    ),
    {
      id: 'exchange-rates:khqr-return',
      key: input => input.review.id,
      successMessage: (review: KhqrReview) => `Return recorded for order ${reviewOrderNumber(review)}`,
      errorMessage: 'Could not record the return',
      invalidate: ['exchange-rates'],
    },
  )
}
