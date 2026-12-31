import { requireKnownMethod } from '#server/utils/http-methods'

/** Better Auth's own route builds a `Request` first, so a method it can't take is answered here, as `handleApiRequest` does. */
export default defineEventHandler((event) => {
  if (/^\/api\/auth(?:[/?]|$)/.test(event.path)) requireKnownMethod(event)
})
