import type { MaybeRefOrGetter } from 'vue'
import { qrImage } from '~/utils/qr-code'

/**
 * The QR code a design prints (D345): the cafe's menu on the public site, as the printed menu code
 * (D339), never a table. A cafe with several branches adds the design's branch to the address.
 * `null` where the site has no public address (a local machine): a code that leads nowhere is
 * never drawn.
 */
export function useMenuQr(branchId: MaybeRefOrGetter<string | undefined>, severalBranches: MaybeRefOrGetter<boolean>) {
  const cafe = useCafe()
  const siteAddress = useSiteAddress()
  const url = computed(() => {
    const slug = cafe.data.value?.slug
    const branch = toValue(branchId)
    if (!slug || !branch) return undefined
    return siteAddress(tenantUrl(slug, toValue(severalBranches) ? `/?branch=${encodeURIComponent(branch)}` : '/'))
  })
  return { url, qr: computed(() => (url.value ? qrImage(url.value) : null)) }
}
