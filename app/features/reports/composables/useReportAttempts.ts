import type { ReportMessageInput } from '#shared/contracts/notifications'

const STORAGE_KEY = 'nuk-cafe:report-attempts'

interface ReportAttempt {
  key: string
  destinationId: string
  attachCsv: boolean
  state: 'checking' | 'uncertain' | 'failed' | 'sent'
}

export function useReportAttempts() {
  const entries = useState<Record<string, ReportAttempt>>(STORAGE_KEY, () => {
    if (import.meta.server) return {}
    try {
      return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}') ?? {}
    }
    catch {
      return {}
    }
  })

  /** Persist before dispatch, so an interrupted attempt cannot become a new send on reload. */
  function save(scope: string, attempt: ReportAttempt) {
    const next = { ...entries.value, [scope]: attempt }
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      entries.value = next
      return true
    }
    catch {
      return false
    }
  }

  function clear() {
    entries.value = {}
    try {
      sessionStorage.removeItem(STORAGE_KEY)
    }
    catch {
      // The next identity has a different scope even if storage is unavailable.
    }
  }

  return { entries, save, clear }
}

/** Bind the attempt to the signed-in exporter, cafe, and report filters without storing those fields. */
export async function reportAttemptScope(slug: string, userId: string, report: ReportMessageInput) {
  const query = Object.entries(report.query).sort(([a], [b]) => a.localeCompare(b))
  const bytes = new TextEncoder().encode(JSON.stringify([slug, userId, report.kind, query]))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}
