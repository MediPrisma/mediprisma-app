import type { AssistantSafetyItem } from '@/src/application/stores/assistant-safety.store'
import { AI_REMINDER_UNCHECKED_URL, AI_REMINDER_VISIT_DATE_URL, isAiReminderResource } from '@/src/core/utils/ai-reminder-resource'
import { taipeiDay } from '@/src/core/utils/calendar-day'
import { patientIdsOf } from './embedded-import'
import { safetyItemsIn } from './embedded-safety-items'

/**
 * The AI reminders a Bundle carries as tagged `DetectedIssue`s (#823), in the card's shape. Only
 * those for a visit today or still to come, or written today (Taipei), for the Bundle's one patient; a `DetectedIssue` without the tag
 * (another system's) is not shown. Undefined when there are none.
 */
type Resource = Record<string, unknown>

// Withdrawn by whoever wrote it: not a reminder.
const WITHDRAWN = new Set(['cancelled', 'entered-in-error'])

const SEVERITY: Record<string, AssistantSafetyItem['severity']> = { high: 'high', moderate: 'medium', low: 'low' }

function writtenOn(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  // A bare date is already a day; a time is read in Taiwan.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const instant = Date.parse(value)
  return Number.isNaN(instant) ? undefined : taipeiDay(instant)
}

/** The clinic may be prepared days ahead, so the visit's day decides; without one, only a reminder written today stands. */
function isCurrent(issue: Resource, today: string): boolean {
  const extensions = Array.isArray(issue.extension) ? issue.extension : []
  const visit: unknown = extensions.find((item: { url?: unknown }) => item?.url === AI_REMINDER_VISIT_DATE_URL)?.valueDate
  return writtenOn(issue.identifiedDateTime) === today
    || (typeof visit === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(visit) && visit >= today)
}

function patientOf(issue: Resource, patientId: string, patientUrls: ReadonlySet<string>): boolean {
  const reference = (issue.patient as { reference?: unknown } | undefined)?.reference
  return reference === `Patient/${patientId}` || (typeof reference === 'string' && patientUrls.has(reference))
}

/** The issue as the card's raw reminder: grounds the record has carry their reference. */
function asReminder(issue: Resource): Record<string, unknown> {
  const evidence = (Array.isArray(issue.evidence) ? issue.evidence : []).flatMap((item: { detail?: unknown }) =>
    (Array.isArray(item?.detail) ? item.detail : []).flatMap((detail: { reference?: unknown; display?: unknown }) => {
      const reference = typeof detail?.reference === 'string' ? detail.reference : ''
      const text = typeof detail?.display === 'string' ? detail.display : reference
      return text ? [{ text, source: reference }] : []
    }))
  const unchecked = (Array.isArray(issue.extension) ? issue.extension : [])
    .filter((item: { url?: unknown }) => item?.url === AI_REMINDER_UNCHECKED_URL)
    .map((item: { valueCode?: unknown }) => String(item.valueCode ?? 'unchecked'))
  return {
    text: (issue.code as { text?: unknown } | undefined)?.text,
    why: typeof issue.detail === 'string' ? issue.detail : '',
    severity: SEVERITY[String(issue.severity)],
    drugs: [],
    evidence,
    unchecked,
  }
}

export function detectedIssueReminders(bundle: unknown, now = Date.now()): { patientId: string; items: AssistantSafetyItem[] } | undefined {
  const patients = patientIdsOf(bundle)
  if (patients.length !== 1) return undefined
  const entries = (bundle as { entry?: unknown } | null)?.entry
  if (!Array.isArray(entries)) return undefined
  const patientUrls = new Set(entries.flatMap((entry: { fullUrl?: unknown; resource?: Resource }) =>
    entry?.resource?.resourceType === 'Patient' && typeof entry.fullUrl === 'string' ? [entry.fullUrl] : []))
  const today = taipeiDay(now)
  const issues = entries.flatMap((entry: { resource?: Resource }) => {
    const issue = entry?.resource
    return issue?.resourceType === 'DetectedIssue' && isAiReminderResource(issue) && !WITHDRAWN.has(String(issue.status))
      && isCurrent(issue, today) && patientOf(issue, patients[0], patientUrls) ? [asReminder(issue)] : []
  })
  if (!issues.length) return undefined
  const items = safetyItemsIn(issues, bundle)
  return items.length ? { patientId: patients[0], items } : undefined
}
