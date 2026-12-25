import type { AssistantSafetyItem, AssistantSafetyRecord } from '@/src/application/stores/assistant-safety.store'
import { patientIdsOf } from './embedded-import'

/**
 * The AI reminders the 門診 AI 助理 sends with a record (`safetyItems` on mediprisma:embed-import,
 * #804, mediprisma-ai-assistant#898). Optional: a message without them, or with them in a shape this
 * version does not read, imports as before and shows none. A reminder that is not well formed is
 * left out; the others stand.
 */
const SEVERITIES = ['high', 'medium', 'low'] as const
const MAX_ITEMS = 50
const MAX_TEXT = 2000

const text = (value: unknown, max = MAX_TEXT): string | undefined => (typeof value === 'string' && value.length <= max ? value : undefined)
const strings = (value: unknown): string[] | undefined => (Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : undefined)

type Resource = Record<string, unknown> & { resourceType?: unknown; id?: unknown }
type Concept = { text?: unknown; coding?: { display?: unknown; code?: unknown }[] } | undefined

function conceptName(concept: Concept): string | undefined {
  if (!concept || typeof concept !== 'object') return undefined
  if (typeof concept.text === 'string' && concept.text) return concept.text
  // A bare code (a LOINC number) names nothing a clinician reads: the assistant's own line does.
  const name = Array.isArray(concept.coding) ? concept.coding.find((item) => typeof item?.display === 'string' && item.display)?.display : undefined
  return typeof name === 'string' && name ? name : undefined
}

function valueOf(resource: Resource): string | undefined {
  const quantity = resource.valueQuantity as { value?: unknown; unit?: unknown } | undefined
  // A bound (>90, <0.5) is not the value: its comparator stays with it.
  const comparator = ['<', '<=', '>=', '>'].find((item) => item === (quantity as { comparator?: unknown } | undefined)?.comparator) ?? ''
  if (quantity && typeof quantity.value === 'number') return `${comparator}${quantity.value}${typeof quantity.unit === 'string' && quantity.unit ? ` ${quantity.unit}` : ''}`
  if (typeof resource.valueString === 'string') return resource.valueString
  return conceptName(resource.valueCodeableConcept as Concept)
}

function dateOf(resource: Resource): string | undefined {
  const period = resource.period as { start?: unknown } | undefined
  const effectivePeriod = resource.effectivePeriod as { start?: unknown } | undefined
  const found = [resource.effectiveDateTime, effectivePeriod?.start, resource.issued, resource.authoredOn, resource.whenHandedOver,
    resource.recordedDate, resource.onsetDateTime, resource.date, period?.start].find((item) => typeof item === 'string' && item)
  return typeof found === 'string' ? found.slice(0, 10) : undefined
}

/** What the record says of a resource, in one line; the assistant's line where the record names it no way a clinician reads. */
export function recordLabel(resource: Resource, given: string): string {
  const name = conceptName((resource.code ?? resource.medicationCodeableConcept ?? (Array.isArray(resource.type) ? resource.type[0] : undefined)) as Concept)
  if (!name) return given
  const value = resource.resourceType === 'Observation' ? valueOf(resource) : undefined
  return [name, value].filter(Boolean).join(' ')
}

/**
 * The resources of a Bundle by their full URL and by `Type/id`. A `Type/id` two entries share (two
 * sources' copies) names neither: the import tells them apart under other ids, so neither is the one
 * the assistant cited.
 */
function indexOf(bundle: unknown): { byUrl: Map<string, Resource>; byId: Map<string, Resource | null> } {
  const byUrl = new Map<string, Resource>()
  const byId = new Map<string, Resource | null>()
  const entries = (bundle as { entry?: { fullUrl?: unknown; resource?: Resource }[] } | null)?.entry ?? []
  for (const entry of Array.isArray(entries) ? entries : []) {
    const resource = entry?.resource
    if (!resource || typeof resource.resourceType !== 'string' || typeof resource.id !== 'string') continue
    const key = `${resource.resourceType}/${resource.id}`
    byId.set(key, byId.has(key) ? null : resource)
    if (typeof entry.fullUrl === 'string') byUrl.set(entry.fullUrl, resource)
  }
  return { byUrl, byId }
}

/**
 * The cited resource: an absolute reference only by the entry with that exact full URL, a relative
 * `Type/id` only where one entry has it; and only one the import keeps under its own id.
 */
function recordFor(index: ReturnType<typeof indexOf>, source: string, given: string): AssistantSafetyRecord | undefined {
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(source)
  const resource = absolute ? index.byUrl.get(source) : index.byId.get(source)
  if (!resource || !index.byId.get(`${resource.resourceType}/${resource.id}`)) return undefined
  const date = dateOf(resource)
  return { resourceType: String(resource.resourceType), resourceId: String(resource.id), label: recordLabel(resource, given), ...(date ? { date } : {}) }
}

function itemOf(raw: unknown, index: ReturnType<typeof indexOf>): AssistantSafetyItem | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const item = raw as Record<string, unknown>
  const said = text(item.text)?.trim()
  const why = item.why === undefined ? '' : text(item.why)
  const severity = SEVERITIES.find((level) => level === item.severity)
  const drugs = item.drugs === undefined ? [] : strings(item.drugs)
  const unchecked = item.unchecked === undefined ? [] : strings(item.unchecked)
  const evidence = item.evidence === undefined ? [] : Array.isArray(item.evidence) ? item.evidence : undefined
  if (!said || why === undefined || !severity || !drugs || !unchecked || !evidence) return undefined
  const lines = evidence.flatMap((line) => {
    const lineText = text((line as { text?: unknown } | null)?.text)
    const source = text((line as { source?: unknown } | null)?.source, 500)
    if (lineText === undefined || source === undefined) return []
    const record = source ? recordFor(index, source, lineText) : undefined
    return [{ text: lineText, source, ...(record ? { record } : {}) }]
  })
  return { text: said, why, severity, drugs, evidence: lines, unchecked: unchecked.length > 0 }
}

/**
 * The reminders to keep for the record just imported: only when the message's record and the record
 * now loaded are the same one patient. Undefined when there are none to show.
 */
export function embeddedSafetyItems(raw: unknown, bundleText: string, loadedPatientIds: readonly string[]): { patientId: string; items: AssistantSafetyItem[] } | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined
  let bundle: unknown
  try {
    bundle = JSON.parse(bundleText)
  } catch {
    return undefined
  }
  const sent = patientIdsOf(bundle)
  if (sent.length !== 1 || loadedPatientIds.length !== 1 || sent[0] !== loadedPatientIds[0]) return undefined
  const items = safetyItemsIn(raw, bundle)
  return items.length ? { patientId: sent[0], items } : undefined
}

/** The well-formed reminders of `raw`, each ground matched to the resource of `bundle` it cites. */
export function safetyItemsIn(raw: readonly unknown[], bundle: unknown): AssistantSafetyItem[] {
  const index = indexOf(bundle)
  return raw.slice(0, MAX_ITEMS).flatMap((item) => itemOf(item, index) ?? [])
}
