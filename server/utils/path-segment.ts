/**
 * One segment of a request's path, decoded. A broken `%` code stays as it was sent, as h3 and oRPC
 * do: it then names no record and gets the same answer as any unknown address.
 */
export function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  }
  catch {
    return segment
  }
}
