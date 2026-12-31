// 上次門診 — pure selectors behind the tab that gathers every lab and report a
// hospital (院內) outpatient visit ordered.
//
// The hospital bridge links each result to the Encounter whose order produced
// it (Observation/DiagnosticReport.encounter, from the matched outpatient
// order), even when the exam ran days later — an echo booked at the visit and
// read the next week still points back at that visit. Local import also adds
// a date-matched `encounter` to results that had none and marks it
// `_encounterInferred`; that convenience link only says "same day", not
// "ordered here", so it never places a result in this tab.

import { getAnalyteLabel, getAnalyteCanonicalKey } from "@voho0000/clinical-lab-normalization/canonical"
import { categorizeObservation } from "@/src/shared/utils/lab-categories"
import { getLabPivotTestIdentity } from "@/src/shared/utils/lab-pivot.utils"
import { vghtpeCkdEpiRows } from "@/src/shared/utils/vghtpe-cloud-egfr"
import { getInterpretationTag, getReferenceRangeComparison } from "@voho0000/clinical-lab-normalization/interpretation"
import { isVghtpeSource } from "@/src/shared/utils/clinical-source-identity"
import { getReferenceId } from "@/features/clinical-summary/visit-history/utils/formatters"

const RECONCILIATION_TAG_SYSTEM = 'urn:wildcatch:reconciliation'
const RECONCILED_HOSPITAL_OUTPATIENT = 'cloud-vghtpe-outpatient'

// Same statuses the visit history lists; cancelled, entered-in-error and
// planned encounters never happened.
const LISTED_STATUSES = new Set(['finished', 'in-progress', 'arrived', 'unknown'])

/** A hospital-sourced encounter, including a hospital visit that import merged
 *  into its matching cloud record (the merged record keeps the cloud source
 *  but carries the hospital copy and a reconciliation tag). */
export function isHospitalSourcedEncounter(encounter: any): boolean {
  if (!encounter) return false
  if (isVghtpeSource(encounter)) return true
  if (Array.isArray(encounter._sourceEncounterRecords)
    && encounter._sourceEncounterRecords.some((source: any) => source && isVghtpeSource(source))) return true
  return Array.isArray(encounter.meta?.tag) && encounter.meta.tag.some((tag: any) =>
    tag?.system === RECONCILIATION_TAG_SYSTEM && tag?.code === RECONCILED_HOSPITAL_OUTPATIENT)
}

export function isAmbulatoryEncounter(encounter: any): boolean {
  const classCode = String(encounter?.class?.code ?? '').trim().toUpperCase()
  return classCode === 'AMB'
    && LISTED_STATUSES.has(encounter?.status)
    && typeof encounter?.period?.start === 'string'
    && encounter.period.start.length >= 10
}

export function isHospitalOutpatientEncounter(encounter: any): boolean {
  return isAmbulatoryEncounter(encounter) && isHospitalSourcedEncounter(encounter)
}

/** The tab exists only for a chart that holds at least one hospital
 *  outpatient visit; a cloud-only chart (雲端病歷 / 健康存摺) never shows it. */
export function hasHospitalOutpatientVisit(encounters: readonly any[] | undefined): boolean {
  return Array.isArray(encounters) && encounters.some(isHospitalOutpatientEncounter)
}

/** The physician as people say it: HIS appends the staff code, 「王志明 (DOC1234A)」. */
export function displayClinicianName(name: string | null | undefined): string {
  return (name ?? '').replace(/\s*[(（]\s*DOC[A-Z0-9]+\s*[)）]\s*$/i, '').trim()
}

/** The staff code HIS appends to a visit's physician, 「王志明 (DOC1234A)」 → DOC1234A: what
 *  tells two physicians of the same name apart. Undefined when the visit names none. */
export function clinicianCode(name: string | null | undefined): string | undefined {
  const match = (name ?? '').normalize('NFKC').match(/[(（]\s*(DOC[A-Z0-9]+)\s*[)）]\s*$/i)
  return match ? match[1].toUpperCase() : undefined
}

/** One physician of the visit list: by staff code when HIS wrote one, else by
 *  name, so two physicians of one name never merge into one. */
export function physicianKey(visit: { physician?: string; physicianId?: string }): string | undefined {
  return visit.physicianId ? `code:${visit.physicianId}` : visit.physician ? `name:${visit.physician}` : undefined
}

/** Whether a visit is the viewing doctor's own: its physician's staff code is
 *  the one 北榮懷爾抓抓 handed over. A name alone never matches. */
export function isOwnVisit(visit: { physicianId?: string } | null | undefined, ownDoctorId: string | null | undefined): boolean {
  return !!ownDoctorId && visit?.physicianId === ownDoctorId
}

/** A vital sign (blood pressure, pulse, height, weight…). The hospital bridge
 *  links the ones charted at a visit to that visit, correctly, but they are
 *  measured there, not ordered: this tab never lists them. */
export function isVitalSignObservation(observation: any): boolean {
  return Array.isArray(observation?.category) && observation.category.some((category: any) =>
    Array.isArray(category?.coding) && category.coding.some((coding: any) => coding?.code === 'vital-signs'))
}

/** The visits a result was ordered at: the source's own encounter link, plus
 *  the visit of every outpatient order it is basedOn. One request can serve
 *  several same-day visits (a combined draw), so a result may belong to more
 *  than one. Import's same-day inference never counts. */
export function orderingVisitIds(resource: any): string[] {
  const visits = new Set<string>()
  const linked = resource?._encounterInferred === true ? null : getReferenceId(resource?.encounter)
  if (linked) visits.add(linked)
  if (Array.isArray(resource?._orderEncounterIds)) {
    for (const id of resource._orderEncounterIds) if (typeof id === 'string' && id) visits.add(id)
  }
  return [...visits]
}

/**
 * The results ordered at one visit (any of `visitIds`: the visit and the
 * source records it was projected from), each returned with its encounter set
 * to `visitId` so the visit grouping places it there. `shared` holds the ids of
 * those also ordered at another visit.
 */
export function resultsOrderedAt<T>(
  resources: readonly T[] | undefined,
  visitIds: ReadonlySet<string>,
  visitId: string,
): { results: T[]; shared: Set<string> } {
  const results: T[] = []
  const shared = new Set<string>()
  for (const resource of resources ?? []) {
    const visits = orderingVisitIds(resource)
    if (!visits.some((id) => visitIds.has(id))) continue
    const id = (resource as any)?.id
    if (typeof id === 'string' && visits.some((other) => !visitIds.has(other))) shared.add(id)
    results.push({ ...resource, encounter: { reference: `Encounter/${visitId}` }, _encounterInferred: false } as T)
  }
  return { results, shared }
}

export type PriorLabValue = {
  value: string
  date: string
  /** The earlier result's own unit, set only when it differs from this
   *  result's: the figures are then on different scales and are not converted. */
  unit?: string
}

// Refine the original identity, never broaden it. A name alone can mix
// urine and blood. A pivot fallback alone can mix ketones and glucose.
export function analyteKey(observation: any, ckdEpiRows?: ReadonlySet<unknown>): string | null {
  if (!observation?.code) return null
  const analyte = getAnalyteCanonicalKey(observation) ?? getAnalyteLabel(observation)
  if (!analyte) return null
  const categoryId = categorizeObservation(observation)?.id
  const { mapKey } = getLabPivotTestIdentity(observation, categoryId, 'standardized', ckdEpiRows)
  return JSON.stringify([analyte, categoryId, mapKey])
}

function observationWhen(observation: any): string {
  const when = observation?.effectiveDateTime ?? observation?.effectivePeriod?.start ?? observation?.issued
  return typeof when === 'string' ? when : ''
}

function observationDay(observation: any): string {
  return recordDay(observationWhen(observation))
}

function compactValue(observation: any): string {
  const quantity = observation?.valueQuantity
  if (quantity && quantity.value != null) {
    const comparator = typeof quantity.comparator === 'string' ? quantity.comparator : ''
    return `${comparator}${quantity.value}`
  }
  return typeof observation?.valueString === 'string' ? observation.valueString.trim() : ''
}

function quantityUnit(observation: any): string {
  const quantity = observation?.valueQuantity
  const unit = typeof quantity?.unit === 'string' && quantity.unit.trim() ? quantity.unit : quantity?.code
  return typeof unit === 'string' ? unit.trim() : ''
}

// Method-specific measured HbA1c fractions may share the percent history.
// Calculated values, IFCC and mass concentrations keep their own codes.
const MEASURED_A1C = new Set(['4548-4', '17856-6', '4549-2'])

function comparisonKeys(observations: any[]): Map<string, string> {
  const ckdEpiRows = vghtpeCkdEpiRows(observations)
  const keys = new Map<string, string>()
  const candidates = new Map<string, Set<string>>()
  const uncoded = new Map<string, string>()
  for (const observation of observations) {
    const id = observation?.id
    if (!id || observation.status === 'entered-in-error' || observation.status === 'cancelled') continue
    const identity = analyteKey(observation, ckdEpiRows)
    if (!identity) continue

    const unit = quantityUnit(observation).normalize('NFKC')
    const codes = new Set<string>()
    const codings = observation.code?.coding
    for (const coding of Array.isArray(codings) ? codings : []) {
      if (!/^https?:\/\/loinc\.org\/?$/i.test(coding?.system) || typeof coding.code !== 'string') continue
      const code = coding.code.trim()
      if (code) codes.add(unit === '%' && MEASURED_A1C.has(code) ? '4548-4' : code)
    }
    // Conflicting codings cannot establish an identity. Leave the individual
    // result visible without using it as another result's previous value.
    if (codes.size > 1) continue
    const [code] = codes
    const isA1c = getAnalyteCanonicalKey(observation) === 'HBA1C'
    if (isA1c && !unit) continue
    const fallback = JSON.stringify([identity, unit])
    if (!code) {
      uncoded.set(id, fallback)
      continue
    }
    const key = JSON.stringify([identity, code, isA1c ? unit : null])
    keys.set(id, key)
    const matches = candidates.get(fallback) ?? new Set<string>()
    matches.add(key)
    candidates.set(fallback, matches)
  }
  // Decide after seeing every explicit code. An uncoded middle row must
  // never connect two different coded histories, regardless of input order.
  for (const [id, fallback] of uncoded) {
    const matches = candidates.get(fallback)
    if (!matches) keys.set(id, fallback)
    else if (matches.size === 1) keys.set(id, [...matches][0])
  }
  return keys
}

function allObservations(observations: readonly any[], reports: readonly any[]): any[] {
  const byId = new Map<string, any>()
  const unnamed: any[] = []
  const add = (observation: any) => {
    if (!observation) return
    if (typeof observation.id === 'string' && observation.id) {
      if (!byId.has(observation.id)) byId.set(observation.id, observation)
    } else unnamed.push(observation)
  }
  observations.forEach(add)
  reports.forEach((report: any) => {
    if (Array.isArray(report?._observations)) report._observations.forEach(add)
  })
  return [...byId.values(), ...unnamed]
}

/**
 * For each observation id, the same analyte's most recent result from an
 * EARLIER day, from any source. A same-day result is not "previous": it is a
 * repeat draw or the other source's copy of this one.
 */
export function buildPriorLabValues(
  observations: readonly any[] | undefined,
  reports: readonly any[] | undefined,
): Map<string, PriorLabValue> {
  const all = allObservations(observations ?? [], reports ?? [])
  const keys = comparisonKeys(all)
  const byAnalyte = new Map<string, Array<{ day: string; time: number; observation: any }>>()
  for (const observation of all) {
    if (observation?.status === 'entered-in-error' || observation?.status === 'cancelled') continue
    const key = keys.get(observation.id)
    const day = observationDay(observation)
    if (!key || !day || !compactValue(observation)) continue
    const series = byAnalyte.get(key) ?? []
    series.push({ day, time: Date.parse(observationWhen(observation)) || 0, observation })
    byAnalyte.set(key, series)
  }

  const prior = new Map<string, PriorLabValue>()
  for (const series of byAnalyte.values()) {
    // Within a day by draw time: the previous value is that day's latest draw.
    series.sort((a, b) => a.day.localeCompare(b.day) || a.time - b.time)
    let earlier: { day: string; observation: any } | null = null
    let index = 0
    while (index < series.length) {
      const day = series[index].day
      const sameDay: any[] = []
      while (index < series.length && series[index].day === day) sameDay.push(series[index++].observation)
      if (earlier) {
        for (const observation of sameDay) {
          if (typeof observation?.id === 'string' && observation.id) {
            const unit = quantityUnit(earlier.observation)
            prior.set(observation.id, {
              value: compactValue(earlier.observation),
              date: earlier.day,
              ...(unit && unit.toLowerCase() !== quantityUnit(observation).toLowerCase() ? { unit } : {}),
            })
          }
        }
      }
      earlier = { day, observation: sameDay[sameDay.length - 1] }
    }
  }
  return prior
}

/**
 * For a result the source did not flag, whether its value sits above or below
 * the reference range — the same fallback the reports tab badges. Keyed like
 * the visit view's rows: the observation id, or `${observationId}-${index}`
 * for a component without its own id.
 */
export function buildRangeComparisons(
  observations: readonly any[] | undefined,
  reports: readonly any[] | undefined,
): Map<string, 'high' | 'low'> {
  const comparisons = new Map<string, 'high' | 'low'>()
  const record = (id: string | undefined, result: any) => {
    if (!id || getInterpretationTag(result?.interpretation)) return
    const comparison = getReferenceRangeComparison(result)
    if (comparison === 'high' || comparison === 'low') comparisons.set(id, comparison)
  }
  for (const observation of allObservations(observations ?? [], reports ?? [])) {
    record(observation?.id, observation)
    if (Array.isArray(observation?.component)) {
      observation.component.forEach((component: any, index: number) => {
        record(component?.id || `${observation?.id || 'component'}-${index}`, component)
      })
    }
  }
  return comparisons
}

/** The doctor's own most recent visit before `today` (YYYY-MM-DD): the
 *  visit "since I last saw this patient" starts from. Today's visit is the one
 *  in progress, not the last one. `visits` are newest first. */
export function lastOwnVisitBefore<T extends { date: string; physicianId?: string }>(
  visits: readonly T[],
  ownDoctorId: string | null | undefined,
  today: string,
): T | undefined {
  return visits.find((visit) => visit.date.slice(0, 10) < today && isOwnVisit(visit, ownDoctorId))
}

/** The issue time of the hospital's own record. The NHI cloud's is when the
 *  file was uploaded, often long after the result was known: never used. */
function hospitalIssued(resource: any): string | undefined {
  return resource?.issued && isVghtpeSource(resource) ? resource.issued : undefined
}

/**
 * A panel can carry the draw time its members lack. Members without one of
 * their own (the standalone copy of a member too) take their report's, and a
 * result with no draw time at all takes the hospital's issue time, so which
 * result is newest, its previous value and the day shown all agree.
 */
export function withReportTimes(observations: readonly any[], reports: readonly any[]): { observations: any[]; reports: any[] } {
  const start = (resource: any) => resource?.effectiveDateTime ?? resource?.effectivePeriod?.start
  const taken = new Map<string, string>()
  const timed = (observation: any, when: string | undefined) =>
    observation && when && !observation.effectiveDateTime ? { ...observation, effectiveDateTime: when } : observation
  const timedReports = reports.map((report) => {
    if (!Array.isArray(report?._observations)) return report
    const members = report._observations.map((member: any) => {
      const when = start(member) ?? start(report) ?? hospitalIssued(member?.issued ? member : report)
      if (member?.id && when && !start(member)) taken.set(member.id, when)
      return timed(member, when)
    })
    return { ...report, _observations: members }
  })
  return {
    observations: observations.map((observation) =>
      timed(observation, start(observation) ?? taken.get(observation?.id) ?? hospitalIssued(observation))),
    reports: timedReports,
  }
}

/** A record's time on Taiwan's clock; a date, or a time that names no zone, is kept as written. */
export function taipeiTime(when: string): string {
  const instant = /T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(when) ? Date.parse(when) : NaN
  return Number.isNaN(instant) ? when : new Date(instant + 8 * 60 * 60 * 1000).toISOString().replace(/Z$/, '+08:00')
}

/** The Taiwan day of a record's time. */
export function recordDay(when: unknown): string {
  return typeof when === 'string' ? taipeiTime(when).slice(0, 10) : ''
}

/**
 * The latest day each result (by resource id) became known: the day it was
 * done, or the day its report was issued when that is later — a culture or a
 * pathology taken before a visit can be read after it. Only the hospital's own
 * issue day counts: the NHI cloud's is the day the file was uploaded, often
 * long after the result was known. A panel's member without a day of its own
 * takes its report's. Days are Taiwan's, however the source writes the time.
 */
export function buildResultDays(
  observations: readonly any[] | undefined,
  reports: readonly any[] | undefined,
): Map<string, string> {
  const days = new Map<string, string>()
  const doneDay = (resource: any) => recordDay(resource?.effectiveDateTime ?? resource?.effectivePeriod?.start)
  const issuedDay = (resource: any) => recordDay(hospitalIssued(resource))
  const add = (resource: any, done: string, issued: string) => {
    if (typeof resource?.id !== 'string' || !resource.id) return
    const day = issued > done ? issued : done
    if (day > (days.get(resource.id) ?? '')) days.set(resource.id, day)
  }
  for (const observation of observations ?? []) add(observation, doneDay(observation), issuedDay(observation))
  for (const report of reports ?? []) {
    add(report, doneDay(report), issuedDay(report))
    for (const member of report?._observations ?? []) {
      add(member, doneDay(member) || doneDay(report), issuedDay(member?.issued ? member : report))
    }
  }
  return days
}

/** One visit's results narrowed to those known on or after `from` (YYYY-MM-DD). */
export function resultsKnownSince<T extends MergeableTest, R extends { id: string; row: { diagnosticReportIds?: string[] } }>(
  details: MergeableDetails<T, R>,
  resultDays: ReadonlyMap<string, string>,
  from: string,
): MergeableDetails<T, R> {
  const known = (id: string) => (resultDays.get(id) ?? '') >= from
  const testGroups = details.testGroups
    .map((group) => ({ ...group, tests: group.tests.filter((test) => known(test.id)) }))
    .filter((group) => group.tests.length > 0)
  return {
    tests: details.tests.filter((test) => known(test.id)),
    testGroups,
    reports: details.reports.filter((report) => (report.row.diagnosticReportIds ?? [report.id]).some(known)),
  }
}

/** An inpatient stay: its first and last Taiwan day; one still in progress has no last day yet. */
export type InpatientStay = { start: string; end?: string }

const INPATIENT_CLASSES = new Set(['IMP', 'ACUTE', 'NONAC'])

/** The stays on the chart, earliest first. One neither ended nor in progress covers only its first day:
 *  a missing discharge day must not turn everything after it into inpatient results. */
export function inpatientStays(encounters: readonly any[] | undefined): InpatientStay[] {
  return (encounters ?? []).flatMap((encounter: any) => {
    const start = recordDay(encounter?.period?.start)
    if (!start || !INPATIENT_CLASSES.has(encounter?.class?.code) || !LISTED_STATUSES.has(encounter?.status)) return []
    const end = recordDay(encounter.period.end)
    if (!end && encounter.status === 'in-progress') return [{ start }]
    return [{ start, end: end > start ? end : start }]
  }).sort((a, b) => a.start.localeCompare(b.start))
}

export function stayOn(stays: readonly InpatientStay[], day: string): InpatientStay | undefined {
  return day ? stays.find((stay) => stay.start <= day && (!stay.end || day <= stay.end)) : undefined
}

/**
 * The hospital's own results that no listed visit ordered, as far as HIS says: an order it could not match to a
 * request, an emergency visit's, a stay's. `stay` are those done while the patient was admitted. A panel's members go
 * with it, except those a visit already lists: a linked panel's, or ones linked on their own. A panel with no day of
 * its own or its members' takes the hospital's issue day. The NHI cloud's copies are not included.
 */
export function resultsWithoutVisit(
  observations: readonly any[],
  reports: readonly any[],
  visitIds: ReadonlySet<string>,
  stays: readonly InpatientStay[],
): Record<'outside' | 'stay', { observations: any[]; reports: any[] }> {
  const found = { outside: { observations: [] as any[], reports: [] as any[] }, stay: { observations: [] as any[], reports: [] as any[] } }
  const linked = (resource: any) => orderingVisitIds(resource).some((id) => visitIds.has(id))
  const doneDay = (resource: any) => recordDay(resource?.effectiveDateTime ?? resource?.effectivePeriod?.start)
  const membersOf = (report: any): any[] => (Array.isArray(report?._observations) ? report._observations : [])
  // What a visit lists by itself: a linked panel's members, and every result with a link of its own.
  const listed = new Set<string | undefined>(observations.filter(linked).map((observation) => observation?.id))
  for (const report of reports) if (linked(report)) for (const member of membersOf(report)) listed.add(member?.id)
  listed.delete(undefined)
  const placed = new Map<string, 'outside' | 'stay'>()
  for (const report of reports) {
    if (linked(report) || !isVghtpeSource(report)) continue
    const day = doneDay(report) || membersOf(report).map(doneDay).find(Boolean) || recordDay(hospitalIssued(report))
    const place = stayOn(stays, day) ? 'stay' as const : 'outside' as const
    const members = membersOf(report).filter((member) => !listed.has(member?.id))
    for (const member of members) if (member?.id) placed.set(member.id, place)
    found[place].reports.push(members.length < membersOf(report).length ? { ...report, _observations: members } : report)
  }
  for (const observation of observations) {
    const place = linked(observation) || listed.has(observation?.id) ? null
      : placed.get(observation?.id) ?? (!isVghtpeSource(observation) ? null
        : stayOn(stays, doneDay(observation)) ? 'stay' as const : 'outside' as const)
    if (place) found[place].observations.push(observation)
  }
  return found
}

/** By Taiwan day, then by the clock within it: two sources may write one moment in different zones. */
function isLater(when: string | undefined, other: string | undefined): boolean {
  const order = recordDay(when).localeCompare(recordDay(other))
  return order !== 0 ? order > 0 : (Date.parse(when ?? '') || 0) > (Date.parse(other ?? '') || 0)
}

type MergeableTest = { id: string; effectiveDateTime?: string }
type MergeableDetails<T extends MergeableTest, R extends { id: string; row: { diagnosticReportIds?: string[] } }> = {
  tests: T[]
  testGroups: Array<{ categoryId: string | null; tests: T[] }>
  reports: R[]
}

/**
 * Several visits' results as one list. An analyte ordered at more than one
 * visit shows once, as its most recent result (the earlier ones are its
 * "previous" value and its trend); a combined draw listed under two visits
 * shows once. Results with no analyte identity are all kept. `details` are
 * newest visit first, and categories keep their first-seen order.
 */
export function mergeVisitDetails<T extends MergeableTest, R extends { id: string; row: { diagnosticReportIds?: string[] } }>(
  details: ReadonlyArray<MergeableDetails<T, R>>,
  sourceObservations: ReadonlyMap<string, any>,
): MergeableDetails<T, R> {
  const keys = comparisonKeys([...sourceObservations.values()])
  const latest = new Map<string, T>()
  for (const entry of details) {
    for (const test of entry.tests) {
      const key = keys.get(test.id) ?? `id:${test.id}`
      const kept = latest.get(key)
      if (!kept || isLater(test.effectiveDateTime, kept.effectiveDateTime)) latest.set(key, test)
    }
  }
  const keep = new Set([...latest.values()].map((test) => test.id))
  const placed = new Set<string>()
  const groups = new Map<string | null, T[]>()
  for (const entry of details) {
    for (const group of entry.testGroups) {
      const tests = groups.get(group.categoryId) ?? []
      for (const test of group.tests) {
        if (!keep.has(test.id) || placed.has(test.id)) continue
        placed.add(test.id)
        tests.push(test)
      }
      groups.set(group.categoryId, tests)
    }
  }
  const seenReports = new Set<string>()
  const reports = details.flatMap((entry) => entry.reports).filter((report) => {
    const key = report.row.diagnosticReportIds?.length ? report.row.diagnosticReportIds.join('|') : report.id
    return !seenReports.has(key) && !!seenReports.add(key)
  })
  const testGroups = [...groups].map(([categoryId, tests]) => ({ categoryId, tests })).filter((group) => group.tests.length > 0)
  return { tests: testGroups.flatMap((group) => group.tests), testGroups, reports }
}
