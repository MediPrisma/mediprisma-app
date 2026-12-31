"use client"

import { useMemo } from "react"
import { useClinicalData } from "@/src/application/hooks/clinical-data/use-clinical-data-query.hook"
import { useLanguage } from "@/src/application/providers/language.provider"
import { useAudience } from "@/src/application/providers/audience.provider"
import { useOwnDoctorId } from "@/src/application/hooks/use-hospital-capture-reasons.hook"
import { useProgressiveImportStore } from "@/src/application/stores/progressive-import.store"
import { buildIcdDictionary } from "@/src/shared/utils/icd-lookup"
import { isVghtpeSource } from "@/src/shared/utils/clinical-source-identity"
import type { AwaitingOrder } from "@/src/shared/utils/awaiting-order"
import { useVisitHistory, type VisitRecord } from "@/features/clinical-summary/visit-history/hooks/useVisitHistory"
import { useEncounterDetails, type EncounterDetails } from "@/features/clinical-summary/visit-history/hooks/useEncounterDetails"
import {
  buildPriorLabValues,
  buildRangeComparisons,
  buildResultDays,
  clinicianCode,
  displayClinicianName,
  inpatientStays,
  isHospitalOutpatientEncounter,
  isOwnVisit,
  isVitalSignObservation,
  lastOwnVisitBefore,
  mergeVisitDetails,
  orderingVisitIds,
  physicianKey,
  recordDay,
  resultsKnownSince,
  resultsOrderedAt,
  resultsWithoutVisit,
  stayOn,
  withReportTimes,
  type PriorLabValue,
} from "../utils/last-outpatient"

export type HospitalOutpatientVisit = {
  id: string
  /** The visit and the source records it was projected from. */
  encounterIds: string[]
  date: string
  department?: string
  physician?: string
  /** The physician's staff code, when HIS wrote one: 「王志明 (DOC1234A)」. */
  physicianId?: string
  institution?: string
}

/** What an own visit shows: every listed physician's results from that visit
 *  on, only the clinician's own orders' from it on, or that visit alone. "From
 *  it on" is what a visit from that day on ordered, plus what an earlier visit
 *  ordered and only came back since (a three-month draw, with a visit between). */
export type VisitScope = 'since-all' | 'since-own' | 'single'

const EMPTY: never[] = []

// Where results no visit ordered are grouped: not Encounter ids, so no visit ever takes them.
const OUTSIDE = 'last-outpatient:outside'
const STAY = 'last-outpatient:stay'

function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** The hospital's own copy of a visit: the record itself, the hospital copy a
 *  confirmed merge kept, or the hospital partner of an unresolved pair. */
function hospitalCopy(visit: VisitRecord, byId: Map<string, any>): any | undefined {
  const own = byId.get(visit.id)
  if (own && isVghtpeSource(own)) return own
  const merged = own?._sourceEncounterRecords?.find((source: any) => source && isVghtpeSource(source))
  if (merged) return merged
  return (visit.sourceIds ?? []).map((id) => byId.get(id)).find((source) => source && isVghtpeSource(source))
}

function toHospitalVisit(visit: VisitRecord, byId: Map<string, any>): HospitalOutpatientVisit {
  const copy = hospitalCopy(visit, byId)
  const physician = copy?.participant?.find((participant: any) => participant?.individual?.display)?.individual?.display
  const physicianId = clinicianCode(physician || visit.physician)
  const department = typeof copy?.serviceType?.text === 'string' ? copy.serviceType.text : undefined
  return {
    id: visit.id,
    encounterIds: [visit.id, ...(visit.sourceIds ?? [])],
    date: visit.date,
    department: department || visit.department,
    physician: displayClinicianName(physician || visit.physician) || undefined,
    ...(physicianId ? { physicianId } : {}),
    institution: visit.institution,
  }
}

/** `physician` (a physicianKey) narrows the visit list to one physician's visits; null lists
 *  them all. The selected visit is always one the list shows; with none
 *  selected it is the clinician's own last visit, else the newest. An own
 *  visit gathers the listed visits from it on, and what earlier ones ordered
 *  that came back since, unless `scope` is 'single'; everyone's list also
 *  has the hospital's results no visit is known to have ordered. */
export function useLastOutpatient(selectedVisitId: string | null, physician: string | null = null, scope: VisitScope = 'since-all') {
  const { locale } = useLanguage()
  const { audience } = useAudience()
  // The viewing doctor's code from this hand-off; none means no visit is marked as theirs.
  const ownDoctorId = useOwnDoctorId()
  // Read the store, not useProgressiveImportStatus(): that hook also owns the
  // extension's message listener, which the page-level status line mounts once.
  const progressivePhase = useProgressiveImportStore((state) => (state.current ?? state.initialFailure)?.phase)
  const {
    encounters = EMPTY,
    diagnosticReports: everyReport = EMPTY,
    observations: everyObservation = EMPTY,
    conditions = EMPTY,
    resourceReady,
  } = useClinicalData()
  // Vital signs charted at a visit are linked to it but were not ordered there:
  // dropped from the standalone results and from a report's members alike.
  const { observations, reports: diagnosticReports } = useMemo(() => withReportTimes(
    (everyObservation as any[]).filter((observation) => !isVitalSignObservation(observation)),
    (everyReport as any[]).map((report) =>
      Array.isArray(report?._observations) && report._observations.some(isVitalSignObservation)
        ? { ...report, _observations: report._observations.filter((member: any) => !isVitalSignObservation(member)) }
        : report),
  ), [everyObservation, everyReport])

  const isLoading = !resourceReady.encounters
    || !resourceReady.diagnosticReports
    || !resourceReady.observations
    || !resourceReady.conditions

  const icdDict = useMemo(() => buildIcdDictionary(conditions, locale, encounters), [conditions, locale, encounters])
  const visitHistory = useVisitHistory(encounters, icdDict)
  const encounterById = useMemo(() => new Map(encounters.map((encounter: any) => [encounter?.id, encounter])), [encounters])

  const visits = useMemo(() => visitHistory
    .filter((visit) => visit.type === 'outpatient'
      && [visit.id, ...(visit.sourceIds ?? [])].some((id) => isHospitalOutpatientEncounter(encounterById.get(id))))
    .map((visit) => toHospitalVisit(visit, encounterById)), [visitHistory, encounterById])

  // Visits with at least one result of their own, for the visit list.
  const withResults = useMemo(() => {
    const ordered = new Set<string>()
    for (const resource of [...diagnosticReports, ...observations] as any[]) {
      for (const id of orderingVisitIds(resource)) ordered.add(id)
    }
    return new Set(visits.filter((visit) => visit.encounterIds.some((id) => ordered.has(id))).map((visit) => visit.id))
  }, [visits, diagnosticReports, observations])

  // A physician no longer on this chart lists every visit.
  const listedVisits = useMemo(() => {
    const narrowed = physician ? visits.filter((visit) => physicianKey(visit) === physician) : visits
    return narrowed.length > 0 ? narrowed : visits
  }, [visits, physician])
  const visit = (selectedVisitId && listedVisits.find((candidate) => candidate.id === selectedVisitId))
    || lastOwnVisitBefore(listedVisits, ownDoctorId, localDay(new Date()))
    || listedVisits[0]
  // The visits an own visit gathers: itself and every listed one after it.
  const sinceVisits = useMemo(() => {
    if (!visit || scope === 'single' || !isOwnVisit(visit, ownDoctorId)) return EMPTY as HospitalOutpatientVisit[]
    const from = visit.date.slice(0, 10)
    return listedVisits.filter((candidate) => candidate.date.slice(0, 10) >= from
      && (scope === 'since-all' || isOwnVisit(candidate, ownDoctorId)))
  }, [visit, scope, listedVisits, ownDoctorId])

  // Only this visit's results, each placed under it: its own source link or an
  // order of this visit in basedOn (a combined draw belongs to every visit
  // whose order it served). Import's same-day inference never counts.
  const ordered = useMemo(() => {
    if (!visit) return { reports: EMPTY, observations: EMPTY, sharedIds: new Set<string>() }
    const ids = new Set(visit.encounterIds)
    const reports = resultsOrderedAt(diagnosticReports, ids, visit.id)
    const standalone = resultsOrderedAt(observations, ids, visit.id)
    const sharedIds = new Set([...reports.shared, ...standalone.shared])
    // A shared panel's results are shared with it.
    for (const report of reports.results as any[]) {
      if (!sharedIds.has(report.id)) continue
      for (const member of report._observations ?? []) if (member?.id) sharedIds.add(member.id)
    }
    return { reports: reports.results, observations: standalone.results, sharedIds }
  }, [visit, diagnosticReports, observations])

  const stays = useMemo(() => inpatientStays(encounters), [encounters])

  // Every visit's results, each copy placed under its visit, so the visit list
  // can say how many items each one ordered — counted the way the selected
  // visit's summary counts them.
  const everyVisit = useMemo(() => {
    const reports: any[] = []
    const standalone: any[] = []
    for (const candidate of visits) {
      const ids = new Set(candidate.encounterIds)
      reports.push(...resultsOrderedAt(diagnosticReports, ids, candidate.id).results)
      standalone.push(...resultsOrderedAt(observations, ids, candidate.id).results)
    }
    // And the hospital's results no visit is known to have ordered, those of a stay apart.
    const without = resultsWithoutVisit(observations, diagnosticReports, new Set(visits.flatMap((candidate) => candidate.encounterIds)), stays)
    for (const [place, found] of [[OUTSIDE, without.outside], [STAY, without.stay]] as const) {
      const placed = (resource: any) => ({ ...resource, encounter: { reference: `Encounter/${place}` }, _encounterInferred: false })
      reports.push(...found.reports.map(placed))
      standalone.push(...found.observations.map(placed))
    }
    return { reports, observations: standalone }
  }, [visits, stays, diagnosticReports, observations])

  const details = useEncounterDetails(
    EMPTY, everyVisit.reports, everyVisit.observations, EMPTY, EMPTY, EMPTY,
    locale, audience, EMPTY, icdDict, encounters,
  )
  const itemCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const candidate of visits) {
      const entry = details.get(candidate.id) as EncounterDetails | undefined
      counts.set(candidate.id, entry ? entry.tests.length + entry.reports.length : 0)
    }
    return counts
  }, [visits, details])
  // Orders each visit wrote that HIS has no request or report for yet.
  const awaitingOrders = useMemo(() => {
    const byVisit = new Map<string, AwaitingOrder[]>()
    for (const candidate of visits) {
      const seen = new Set<string>()
      const orders = candidate.encounterIds
        .flatMap((id) => (encounterById.get(id)?._awaitingOrders ?? []) as AwaitingOrder[])
        .filter((order) => !seen.has(order.id) && !!seen.add(order.id))
      if (orders.length > 0) byVisit.set(candidate.id, orders)
    }
    return byVisit
  }, [visits, encounterById])
  // Visits known to have written no examination order: a count of zero, never
  // a missing count (a chart imported before visits carried one).
  const withoutOrders = useMemo(() => new Set(visits
    .filter((candidate) => {
      const counts = candidate.encounterIds.map((id) => encounterById.get(id)?._orderCount)
      return counts.includes(0) && !counts.some((count) => !!count)
    })
    .map((candidate) => candidate.id)), [visits, encounterById])
  const priorValues = useMemo(() => buildPriorLabValues(observations, diagnosticReports), [observations, diagnosticReports])
  // The source Observation behind each row, for the shared trend / history pane.
  const sourceObservations = useMemo(() => {
    const byId = new Map<string, any>()
    for (const observation of observations as any[]) if (observation?.id) byId.set(observation.id, observation)
    for (const report of diagnosticReports as any[]) {
      for (const member of report?._observations ?? []) if (member?.id && !byId.has(member.id)) byId.set(member.id, member)
    }
    return byId
  }, [observations, diagnosticReports])
  const rangeComparisons = useMemo(() => buildRangeComparisons(everyVisit.observations, everyVisit.reports), [everyVisit])
  const visitDetails = visit ? details.get(visit.id) as EncounterDetails | undefined : undefined
  const resultDays = useMemo(() => buildResultDays(observations, diagnosticReports), [observations, diagnosticReports])
  // What HIS ties to no visit, known since this one. Everyone's list only: whose order it was is not known.
  const { outside, stay } = useMemo(() => {
    if (!visit || sinceVisits.length === 0 || scope !== 'since-all' || listedVisits.length < visits.length) return { outside: null, stay: null }
    const since = (place: string) => {
      const entry = details.get(place) as EncounterDetails | undefined
      const results = entry && resultsKnownSince(entry, resultDays, recordDay(visit.date))
      return results && results.tests.length + results.reports.length > 0 ? results : null
    }
    const inStay = since(STAY)
    if (!inStay) return { outside: since(OUTSIDE), stay: null }
    const results = mergeVisitDetails([inStay], sourceObservations)
    const days = [...inStay.tests.map((test) => test.effectiveDateTime), ...inStay.reports.map((report) => report.row.effectiveDate)]
    const during = new Set(days.map((day) => stayOn(stays, recordDay(day))))
    return { outside: since(OUTSIDE), stay: { ...results, stays: stays.filter((candidate) => during.has(candidate)) } }
  }, [visit, visits, sinceVisits, listedVisits, scope, details, resultDays, stays, sourceObservations])
  const { sinceDetails, earlierVisits } = useMemo(() => {
    const none = { sinceDetails: null, earlierVisits: EMPTY as HospitalOutpatientVisit[] }
    if (!visit || sinceVisits.length === 0) return none
    const from = visit.date.slice(0, 10)
    const gathered = sinceVisits.flatMap((candidate) => (details.get(candidate.id) as EncounterDetails | undefined) ?? [])
    // An earlier visit's order whose result only came back since this visit.
    const earlier = listedVisits
      .filter((candidate) => candidate.date.slice(0, 10) < from && (scope === 'since-all' || isOwnVisit(candidate, ownDoctorId)))
      .flatMap((candidate) => {
        const entry = details.get(candidate.id) as EncounterDetails | undefined
        const results = entry && resultsKnownSince(entry, resultDays, recordDay(visit.date))
        return results && results.tests.length + results.reports.length > 0 ? [{ visit: candidate, results }] : []
      })
    if (sinceVisits.length < 2 && earlier.length === 0 && !outside) return none
    const merged = mergeVisitDetails([...gathered, ...earlier.map(({ results }) => results), ...(outside ? [outside] : [])], sourceObservations)
    // The earlier visits a listed result came from. One a gathered visit also
    // ordered (a combined draw) is that visit's.
    const own = new Set(gathered.flatMap((entry) => [...entry.tests, ...entry.reports].map((result) => result.id)))
    const listed = new Set([...merged.tests, ...merged.reports].map((result) => result.id))
    const earlierVisits = earlier
      .filter(({ results }) => [...results.tests, ...results.reports].some(({ id }) => listed.has(id) && !own.has(id)))
      .map((entry) => entry.visit)
    return { sinceDetails: merged, earlierVisits }
  }, [visit, sinceVisits, listedVisits, scope, ownDoctorId, details, resultDays, sourceObservations, outside])
  const sharedCount = visitDetails
    ? visitDetails.tests.filter((test) => ordered.sharedIds.has(test.id)).length
      + visitDetails.reports.filter((report) => report.row.diagnosticReportIds?.some((id) => ordered.sharedIds.has(id))).length
    : 0

  return {
    isLoading,
    reportsPending: progressivePhase === 'reports-pending' || progressivePhase === 'reports-pending-partial',
    ownDoctorId,
    visits,
    listedVisits,
    withResults,
    itemCounts,
    awaitingOrders,
    withoutOrders,
    visit,
    /** The visits gathered with an own visit; empty when it shows alone. */
    sinceVisits,
    /** Earlier visits whose results came back since and are listed too. */
    earlierVisits,
    details: sinceDetails ?? visitDetails,
    /** Whether results tied to no visit are among `details`. */
    hasOutside: !!outside,
    /** Results done during a stay since this visit, shown apart. */
    stay,
    sharedCount: sinceDetails ? 0 : sharedCount,
    priorValues: priorValues as Map<string, PriorLabValue>,
    rangeComparisons,
    sourceObservations,
  }
}
