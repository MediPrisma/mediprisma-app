import type { HospitalCaptureEvent } from '@/src/shared/contracts/collector-event'
import { failureFromTag, type Tag } from '@/src/infrastructure/telemetry/hospital-capture'

// Why parts of the 北榮 capture in the active Bundle are missing, read from the
// bounded tags 北榮懷爾抓抓 writes (雲端懷爾抓抓 keeps them). Scoped to this tab's
// active Bundle like the extension version; no clinical content is retained.
const COMPLETENESS_SYSTEM = 'https://github.com/voho0000/EHR-FHIR-BRIDGE/CodeSystem/capture-completeness'
// How a clinic capture used the record 門診助理 prepared ahead of the visit: one closed code.
const STORED_RECORD_SYSTEM = 'https://github.com/voho0000/EHR-FHIR-BRIDGE/CodeSystem/capture-stored-record'
const STORED_RECORD = ['used', 'none', 'signed_out', 'timeout', 'failed', 'unusable'] as const
export type StoredRecordOutcome = typeof STORED_RECORD[number]

export interface LocalBundleCapture {
  failures: HospitalCaptureEvent['failures']
  /** 北榮懷爾抓抓 marked the capture partial but gave no structured reason (older versions). */
  incompleteWithoutReason: boolean
  /** Absent when the capture did not say (switch off, older extension, not a 北榮 capture) or said it twice. */
  storedRecord?: StoredRecordOutcome
}

// Who is viewing, not who the patient saw: the doctor code 北榮懷爾抓抓 has saved, put on the
// Bundle's own tags (never a patient resource). It belongs to this hand-off only; a Bundle
// without it, or naming two different codes, has none.
const OWN_DOCTOR_SYSTEM = 'https://github.com/voho0000/EHR-FHIR-BRIDGE/CodeSystem/own-doctor-id'

/** Only 北榮懷爾抓抓's hand-off says who is viewing; a file someone picks may carry an earlier
 *  viewer's code, so its Bundle loses it here (in place) before it is stored. */
export function forgetOwnDoctor(bundle: unknown): void {
  const meta = (bundle as { meta?: { tag?: unknown } } | null)?.meta
  if (meta && Array.isArray(meta.tag)) meta.tag = meta.tag.filter((t: Tag) => t?.system !== OWN_DOCTOR_SYSTEM)
}

/** The 門診 AI 助理 frames this app beside a clinic and says whose clinic it is: that doctor is the one
 *  viewing, whoever captured the record (its own code is dropped by forgetOwnDoctor first). An unreadable
 *  code names nobody. Changes the Bundle in place, before it is stored. */
export function setOwnDoctor(bundle: unknown, code: unknown): void {
  const own = doctorCode(code)
  const target = bundle as { meta?: { tag?: unknown } } | null
  if (!own || !target) return
  target.meta = { ...target.meta, tag: [...(Array.isArray(target.meta?.tag) ? target.meta.tag : []), { system: OWN_DOCTOR_SYSTEM, code: own }] }
}

let active: LocalBundleCapture | null = null
let ownDoctorId: string | null = null
// While one record replaces another, the code the record still on screen came with; undefined otherwise.
let replacedOwnDoctorId: string | null | undefined
const listeners = new Set<() => void>()

export function rememberLocalBundleCapture(bundle: unknown): void {
  const raw = (bundle as { meta?: { tag?: unknown } } | null)?.meta?.tag
  const tags: Tag[] = Array.isArray(raw) ? raw.filter((t: unknown): t is Tag => !!t && typeof t === 'object') : []
  const failures = tags.map(failureFromTag).filter(f => f !== null).slice(0, 40)
  const partial = tags.some(t => t.system === COMPLETENESS_SYSTEM && t.code === 'partial')
  const stored = tags.filter(t => t.system === STORED_RECORD_SYSTEM)
  const storedRecord = stored.length === 1 ? STORED_RECORD.find(code => code === stored[0].code) : undefined
  const next: LocalBundleCapture | null = failures.length || partial || storedRecord
    ? { failures, incompleteWithoutReason: partial && !failures.length, ...(storedRecord ? { storedRecord } : {}) } : null
  const codes = new Set(tags.filter(t => t.system === OWN_DOCTOR_SYSTEM).map(t => doctorCode(t.code)))
  const nextOwn = codes.size === 1 ? [...codes][0] : null
  if (JSON.stringify(next) === JSON.stringify(active) && nextOwn === ownDoctorId) return
  active = next
  ownDoctorId = nextOwn
  for (const listener of listeners) listener()
}

/** A 北榮 staff code as HIS writes it after a visit's physician, 「DOC1234A」; null for anything else. */
export function doctorCode(value: unknown): string | null {
  const code = typeof value === 'string' ? value.normalize('NFKC').trim().toUpperCase() : ''
  return /^DOC[A-Z0-9]+$/.test(code) ? code : null
}

export function readLocalBundleCapture(): LocalBundleCapture | null { return active }

/** The code of the doctor viewing this hand-off, when one was sent; none while it is being replaced by another. */
export function readLocalBundleOwnDoctor(): string | null { return ownDoctorChanging() ? null : ownDoctorId }

/** A record naming a different viewer is stored but the one on screen is still the last: ask nothing with either code. */
export function ownDoctorChanging(): boolean {
  return replacedOwnDoctorId !== undefined && replacedOwnDoctorId !== ownDoctorId
}

/** Runs a replacement of the active Bundle, `replace` ending once the screen's queries have the new record.
 *  The code is known as soon as the Bundle is stored, before the patient on screen changes; until then it must
 *  not be paired with the previous patient. The same code stays in force throughout. */
export async function whileReplacingRecord<T>(replace: () => Promise<T>): Promise<T> {
  replacedOwnDoctorId = ownDoctorId
  try {
    return await replace()
  } finally {
    const changed = ownDoctorChanging()
    replacedOwnDoctorId = undefined
    if (changed) for (const listener of listeners) listener()
  }
}

export function subscribeLocalBundleCapture(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
