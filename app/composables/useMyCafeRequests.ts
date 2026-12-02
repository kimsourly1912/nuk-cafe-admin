/**
 * The signed-in account's own cafe requests, newest first (`GET /api/me/cafe-requests`, D288). One
 * query for Your cafes, the site root's header and the customer site's account menu; the session
 * boundary clears it with the identity, and the cafe feature's writes invalidate it (`cafe`).
 */
export function useMyCafeRequests() {
  return useApiQuery('cafe:requests', request => apiClient.cafeRequests.mine(undefined, request))
}
