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
import { captureFhirRequestAuth } from '@/features/clinical-decision-support/telemetry/fhir-auth'
import { cdssEndpoint } from '@/features/clinical-decision-support/telemetry/cdss-gateway'

const SITE = 'vghtpe'
const MRN_SYSTEM = 'urn:oid:his.patient.mrn'
const MRN = /^[A-Za-z0-9][A-Za-z0-9-]{0,31}$/
const MAX_BYTES = 2 * 1024 * 1024
const PAGE_SIZE = 50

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

// The stored score, as fhir-server /proms/v1 schema_version 1 keeps it. Only
// promsScales() below reads it; the panel shows scales, so a new stored shape
// (several scales each scored or not, no single total) changes that function only.
const storedScoreV1 = z.discriminatedUnion('status', [
  z.object({ status: z.literal('scored'), rule_version: z.string(), total: z.number(),
    subscales: z.record(z.string(), z.number()).optional() }).passthrough(),
  z.object({ status: z.literal('not-scored'), rule_version: z.string(), reason: z.string() }).passthrough(),
])

/** One scale's stored result. 'total' is the overall score. Not scored is never a number. */
export type PromsScale =
  | { id: string; status: 'scored'; value: number }
  | { id: string; status: 'notScored'; reason: string }

/** The stored score as a list of scales, or null when its shape is not one this panel knows. */
export function promsScales(score: unknown): PromsScale[] | null {
  const v1 = storedScoreV1.safeParse(score)
  if (!v1.success) return null
  if (v1.data.status === 'not-scored') return [{ id: 'total', status: 'notScored', reason: v1.data.reason }]
  return [{ id: 'total', status: 'scored', value: v1.data.total },
    ...Object.entries(v1.data.subscales ?? {}).map(([id, value]) => ({ id, status: 'scored' as const, value }))]
}

const recordBase = z.object({
  submissionId: z.string(), receivedAt: z.string(), authored: z.string(),
  questionnaire: z.object({ url: z.string(), version: z.string() }),
  questionnaireResponse: z.object({
    subject: z.object({ identifier: z.object({ system: z.string().optional(), value: z.string() }).passthrough() }).passthrough().optional(),
    item: z.array(responseItem),
  }).passthrough(),
}).passthrough()
const record = recordBase.extend({ score: z.unknown() })
export type PromsRecord = z.infer<typeof recordBase> & { scales: PromsScale[] }
const listing = z.object({ records: z.array(record), nextBefore: z.string().nullable() }).passthrough()

type QuestionnaireItem = { linkId: string; type?: string; text?: string; item?: QuestionnaireItem[] }
const questionnaireItem: z.ZodType<QuestionnaireItem> = z.lazy(() => z.object({
  linkId: z.string(), type: z.string().optional(), text: z.string().optional(), item: z.array(questionnaireItem).optional(),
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

async function post(path: string, body: unknown, signal: AbortSignal, ownerUid: string): Promise<unknown> {
  const url = cdssEndpoint(path)
  if (!url || !isCollectorSite()) throw new Error('proms_unavailable')
  const auth = await captureFhirRequestAuth(ownerUid)
  const token = await auth.getToken()
  if (signal.aborted || !auth.isCurrent()) throw new Error('proms_cancelled')
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store',
  })
  if (response.status !== 200) throw new Error('proms_unavailable')
  const text = await response.text()
  if (text.length > MAX_BYTES) throw new Error('proms_unavailable')
  if (signal.aborted || !auth.isCurrent()) throw new Error('proms_cancelled')
  return JSON.parse(text)
}

/**
 * This patient's stored responses that the signed-in physician owns, newest
 * received first. Only the first page: the POC keeps a handful per patient.
 * A record naming another chart number is dropped rather than shown.
 */
export async function listPromsResponses(mrn: string, signal: AbortSignal, ownerUid: string): Promise<PromsRecord[]> {
  const data = listing.parse(await post('/proms/v1/responses/list', { site: SITE, mrn, page_size: PAGE_SIZE }, signal, ownerUid))
  return data.records.flatMap(({ score, ...item }) => {
    const subject = item.questionnaireResponse.subject?.identifier
    const scales = promsScales(score)
    // Another chart number, or a score shape this panel cannot read: left out, not guessed at.
    return (!subject || subject.value === mrn) && scales ? [{ ...item, scales }] : []
  })
}

export async function readPromsQuestionnaire(ref: { url: string; version: string }, signal: AbortSignal, ownerUid: string): Promise<PromsQuestionnaire> {
  const parsed = questionnaire.parse(await post('/proms/v1/questionnaires/read', ref, signal, ownerUid))
  if (parsed.url !== ref.url || parsed.version !== ref.version) throw new Error('proms_unavailable')
  return parsed
}

export type PromsAnswerRow = { linkId: string; text: string; answers: PromsAnswer[]; group?: string }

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
      rows.push({ linkId: item.linkId, text: item.text ?? hit?.text ?? item.linkId, answers: hit?.answer ?? [], group })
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
