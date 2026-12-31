'use client'

// Reads stored PROMs (問卷) results from mediprisma-fhir-server /proms/v1.
// Scores were computed when the answers were stored; this module only reads
// and checks their shape. Nothing here scores, rescales or interprets them.
//
// Bundled only into /app-hmc (see proms-panel-flag.ts and
// scripts/build-mediprisma.mjs, which refuses an /app build containing it).
import { z } from 'zod'
import type { PatientEntity } from '@/src/core/entities/patient.entity'
import { isCollectorSite } from '@/src/application/telemetry/collector'
import { fhirApiEndpoint } from '@/src/shared/utils/fhir-api-endpoint'

const SITE = 'vghtpe'
const MRN_SYSTEM = 'urn:oid:his.patient.mrn'
const MRN = /^[A-Za-z0-9][A-Za-z0-9-]{0,31}$/
const MAX_BYTES = 2 * 1024 * 1024
const PAGE_SIZE = 50
// fhir-server PROMS-API: the viewer's current HIS doctor code, sent as `physician_code`.
const PHYSICIAN_CODE = /^DOC[0-9A-Z]{1,17}$/

const coding = z.object({ system: z.string().optional(), code: z.string(), display: z.string().optional() }).passthrough()
const answer = z.object({
  valueCoding: coding.optional(), valueInteger: z.number().optional(), valueDecimal: z.number().optional(),
  valueString: z.string().optional(), valueBoolean: z.boolean().optional(),
}).passthrough()
export type PromsAnswer = z.infer<typeof answer>
type ResponseItem = { linkId: string; text?: string; answer?: PromsAnswer[]; item?: ResponseItem[] }
const responseItem: z.ZodType<ResponseItem> = z.lazy(() => z.object({
  linkId: z.string(), text: z.string().optional(), answer: z.array(answer).optional(), item: z.array(responseItem).optional(),
}).passthrough())

// The stored score. Only promsScales() and promsItemScores() below read it.
// schemaVersion 2 (fhir-server#22): proms core's ScoreResult as computed — a
// list of scales, each scored or not, and no overall total (a scale's `total`
// is its number of questions, not a score).
const count = z.number().int().nonnegative()
const storedScoreV2 = z.object({
  scales: z.array(z.discriminatedUnion('status', [
    z.object({ scaleId: z.string(), status: z.literal('scored'), score: z.number(), answered: count, total: count }).passthrough(),
    z.object({ scaleId: z.string(), status: z.literal('notScored'), reason: z.string(), answered: count, total: count, minAnswered: count }).passthrough(),
  ])).min(1),
}).passthrough()
// schemaVersion 1: the #21 test records only, {status, rule_version, total, subscales}.
const storedScoreV1 = z.discriminatedUnion('status', [
  z.object({ status: z.literal('scored'), rule_version: z.string(), total: z.number(),
    subscales: z.record(z.string(), z.number()).optional() }).passthrough(),
  z.object({ status: z.literal('not-scored'), rule_version: z.string(), reason: z.string() }).passthrough(),
])

/**
 * One scale's stored result, keyed by its stored id. `name` is the stored
 * display name (fhir-server#37), present only on records that carry one.
 * Not scored is never a number.
 */
export type PromsScale =
  | { id: string; name?: string; status: 'scored'; value: number }
  | { id: string; name?: string; status: 'notScored'; reason: string; answered?: number; questions?: number; minAnswered?: number }

// fhir-server#37 optional fields. Read leniently: a malformed one is ignored
// (the id / no item score shows instead), it never hides the record.
const scaleName = z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u)
const nameOf = (value: unknown) => { const parsed = scaleName.safeParse(value); return parsed.success ? { name: parsed.data } : {} }
const itemScore = z.object({ linkId: z.string().min(1), counted: z.number().finite() })

/** The stored score as a list of scales, or null when its shape is not one this panel knows. */
export function promsScales(score: unknown, schemaVersion: unknown): PromsScale[] | null {
  if (schemaVersion === 2) {
    const v2 = storedScoreV2.safeParse(score)
    if (!v2.success) return null
    return v2.data.scales.map(scale => scale.status === 'scored'
      ? { id: scale.scaleId, ...nameOf(scale.name), status: 'scored', value: scale.score }
      : { id: scale.scaleId, ...nameOf(scale.name), status: 'notScored', reason: scale.reason, answered: scale.answered, questions: scale.total, minAnswered: scale.minAnswered })
  }
  const v1 = storedScoreV1.safeParse(score)
  if (!v1.success) return null
  if (v1.data.status === 'not-scored') return [{ id: 'total', status: 'notScored', reason: v1.data.reason }]
  return [{ id: 'total', status: 'scored', value: v1.data.total },
    ...Object.entries(v1.data.subscales ?? {}).map(([id, value]) => ({ id, status: 'scored' as const, value }))]
}

/**
 * Each question's stored counted value (`score.items`, fhir-server#37), by
 * linkId; empty for records without it. Shown as stored, never worked out here.
 * Malformed entries are skipped; the first of a repeated linkId is kept.
 */
export function promsItemScores(score: unknown, schemaVersion: unknown): Map<string, number> {
  const scores = new Map<string, number>()
  const items = schemaVersion === 2 && score && typeof score === 'object' ? (score as { items?: unknown }).items : undefined
  if (!Array.isArray(items)) return scores
  for (const entry of items) {
    const parsed = itemScore.safeParse(entry)
    if (parsed.success && !scores.has(parsed.data.linkId)) scores.set(parsed.data.linkId, parsed.data.counted)
  }
  return scores
}

const recordBase = z.object({
  assignmentId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  submissionId: z.string(), receivedAt: z.string(), authored: z.string(),
  questionnaire: z.object({ url: z.string(), version: z.string() }),
  questionnaireResponse: z.object({
    subject: z.object({ identifier: z.object({ system: z.string().optional(), value: z.string() }).passthrough() }).passthrough().optional(),
    item: z.array(responseItem),
  }).passthrough(),
}).passthrough()
const record = recordBase.extend({ score: z.unknown(), schemaVersion: z.unknown() })
export type PromsRecord = z.infer<typeof recordBase> & { scales: PromsScale[]; itemScores: Map<string, number> }
const listing = z.object({ records: z.array(record), nextBefore: z.string().nullable() }).passthrough()

type QuestionnaireItem = { linkId: string; type?: string; text?: string; answerOption?: PromsAnswer[]; item?: QuestionnaireItem[] }
const questionnaireItem: z.ZodType<QuestionnaireItem> = z.lazy(() => z.object({
  linkId: z.string(), type: z.string().optional(), text: z.string().optional(), answerOption: z.array(answer).optional(),
  item: z.array(questionnaireItem).optional(),
}).passthrough())
const questionnaire = z.object({
  resourceType: z.literal('Questionnaire'), url: z.string(), version: z.string(),
  title: z.string().optional(), name: z.string().optional(), item: z.array(questionnaireItem),
}).passthrough()
export type PromsQuestionnaire = z.infer<typeof questionnaire>

/** The single hospital 病歷號; none (or two different ones) means no lookup. */
export function promsChartNumber(patient: PatientEntity | null): string | null {
  const values = new Set((patient?.identifier ?? [])
    .filter(identifier => identifier.system?.normalize('NFKC').trim() === MRN_SYSTEM)
    .map(identifier => identifier.value?.normalize('NFKC').trim() ?? '')
    .filter(Boolean))
  const [value] = values
  return values.size === 1 && MRN.test(value) ? value : null
}

/** The HIS doctor code the list request may carry; null (field left out) when there is none or it does not fit the API's format. */
export function promsPhysicianCode(code: string | null | undefined): string | null {
  return code && PHYSICIAN_CODE.test(code) ? code : null
}

/**
 * The signed-in (non-anonymous) Firebase account's ID token, as CDSS storage
 * sends it in its Firebase admission mode. The account must be the one the
 * panel loaded for; null when it is not.
 */
async function firebaseSession(ownerUid: string) {
  if (!['firebase', 'intranet'].includes(process.env.NEXT_PUBLIC_CDSS_ADMISSION ?? '')) return null
  const { auth } = await import('@/src/shared/config/firebase.config')
  const user = auth?.currentUser
  if (!auth || !user || user.isAnonymous || user.uid !== ownerUid) return null
  const isCurrent = () => auth.currentUser === user
  const token = await user.getIdToken().catch(() => null)
  return token && isCurrent() ? { token, isCurrent } : null
}

async function post(path: string, body: unknown, signal: AbortSignal, ownerUid: string): Promise<unknown> {
  const url = fhirApiEndpoint(path)
  if (!url || !isCollectorSite()) throw new Error('proms_unavailable')
  const session = await firebaseSession(ownerUid)
  if (!session) throw new Error('proms_unavailable')
  if (signal.aborted) throw new Error('proms_cancelled')
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store',
  })
  if (response.status !== 200) throw new Error('proms_unavailable')
  const text = await response.text()
  if (text.length > MAX_BYTES) throw new Error('proms_unavailable')
  if (signal.aborted || !session.isCurrent()) throw new Error('proms_cancelled')
  return JSON.parse(text)
}

/**
 * This patient's stored responses the signed-in physician may read, newest
 * received first. Follow receipt cursors under the same account and time budget.
 * With the viewer's HIS doctor code, the request carries it as
 * `physician_code`; without one the field is left out (the request is as before).
 * A record naming another chart number is dropped rather than shown.
 */
export async function listPromsResponses(mrn: string, signal: AbortSignal, ownerUid: string, physicianCode: string | null = null): Promise<PromsRecord[]> {
  const code = promsPhysicianCode(physicianCode)
  const body = { site: SITE, mrn, page_size: PAGE_SIZE, ...(code ? { physician_code: code } : {}) }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(15000)])
  const records: z.infer<typeof record>[] = []
  const seen = new Set<string>()
  let before: string | undefined
  for (;;) {
    const page = listing.parse(await post('/proms/v1/responses/list', { ...body, before }, deadline, ownerUid))
    records.push(...page.records)
    if (page.nextBefore === null) break
    if (!page.nextBefore || seen.has(page.nextBefore)) throw new Error('proms_unavailable')
    before = page.nextBefore
    seen.add(before)
  }
  return records.flatMap(({ score, schemaVersion, ...item }) => {
    const subject = item.questionnaireResponse.subject?.identifier
    const scales = promsScales(score, schemaVersion)
    // Another chart number, or a score shape this panel cannot read: left out, not guessed at.
    return (!subject || subject.value === mrn) && scales ? [{ ...item, scales, itemScores: promsItemScores(score, schemaVersion) }] : []
  })
}

export async function readPromsQuestionnaire(ref: { url: string; version: string }, signal: AbortSignal, ownerUid: string): Promise<PromsQuestionnaire> {
  const parsed = questionnaire.parse(await post('/proms/v1/questionnaires/read', ref, signal, ownerUid))
  if (parsed.url !== ref.url || parsed.version !== ref.version) throw new Error('proms_unavailable')
  return parsed
}

/** `options`: the question's choices in the questionnaire's order, when the questionnaire lists them. */
export type PromsAnswerRow = { linkId: string; text: string; answers: PromsAnswer[]; group?: string; options?: PromsAnswer[] }

/** Whether an answer is this option: same code (and system, when both carry one), or the same plain value. */
export function promsSameAnswer(answer: PromsAnswer, option: PromsAnswer): boolean {
  if (answer.valueCoding || option.valueCoding) {
    const a = answer.valueCoding, b = option.valueCoding
    return !!a && !!b && a.code === b.code && (!a.system || !b.system || a.system === b.system)
  }
  return (['valueInteger', 'valueDecimal', 'valueString', 'valueBoolean'] as const)
    .some(key => answer[key] !== undefined && answer[key] === option[key])
}

/**
 * One row per question, in the questionnaire's order, including questions the
 * patient left blank (answers: []). Without the questionnaire, the answered
 * questions as the response carries them.
 */
export function promsAnswerRows(response: PromsRecord, form: PromsQuestionnaire | null): PromsAnswerRow[] {
  const answered = new Map<string, ResponseItem>()
  const walk = (items: ResponseItem[]) => { for (const item of items) { if (item.answer) answered.set(item.linkId, item); if (item.item) walk(item.item) } }
  walk(response.questionnaireResponse.item)
  if (!form) return [...answered.values()].map(item => ({ linkId: item.linkId, text: item.text ?? item.linkId, answers: item.answer ?? [] }))
  const rows: PromsAnswerRow[] = []
  const fromForm = (items: QuestionnaireItem[], group?: string) => {
    for (const item of items) {
      if (item.type === 'group') { fromForm(item.item ?? [], item.text ?? group); continue }
      if (item.type === 'display') continue
      const hit = answered.get(item.linkId)
      rows.push({ linkId: item.linkId, text: item.text ?? hit?.text ?? item.linkId, answers: hit?.answer ?? [], group,
        ...(item.answerOption?.length ? { options: item.answerOption } : {}) })
      answered.delete(item.linkId)
      if (item.item) fromForm(item.item, group)
    }
  }
  fromForm(form.item)
  // Answers the form does not list (should not happen) stay visible, not dropped.
  for (const item of answered.values()) rows.push({ linkId: item.linkId, text: item.text ?? item.linkId, answers: item.answer ?? [] })
  return rows
}

export function promsAnswerText(value: PromsAnswer): string {
  if (value.valueCoding) return value.valueCoding.display ?? value.valueCoding.code
  if (value.valueInteger !== undefined) return String(value.valueInteger)
  if (value.valueDecimal !== undefined) return String(value.valueDecimal)
  if (value.valueBoolean !== undefined) return String(value.valueBoolean)
  return value.valueString ?? ''
}
