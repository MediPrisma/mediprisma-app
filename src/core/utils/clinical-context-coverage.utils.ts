import type {
  ClinicalContextSection,
  DataFilters,
  DataSelection,
} from '@/src/core/entities/clinical-context.entity'
import type {
  ClinicalDataCollection,
  ClinicalDataQueryKey,
  ClinicalDataQueryStatus,
} from '@/src/core/entities/clinical-data.entity'
import {
  inferGroupFromCategory,
  inferGroupFromDiagnosticReport,
} from '@/src/shared/utils/report-grouping-helpers'
import {
  selectLabOrphanObservations,
  selectOtherObservations,
} from '@/src/core/utils/observation-selectors'
import { scopeClinicalDataForAi } from '@/src/core/utils/ai-clinical-scope.utils'
import { sdkPreservesDistinctSameDayLabResults } from '@/src/shared/utils/sdk-converter-version.utils'

type CoverageSource = Partial<ClinicalDataCollection>

interface CoverageRow {
  label: string
  selected: boolean
  sourceCount: number
  includedCount: number
  queryKeys: ClinicalDataQueryKey[]
  /** Dates of the included records, for a row that holds only part of its source. */
  includedDates?: Array<string | undefined>
}

function stateText(
  keys: ClinicalDataQueryKey[],
  statuses: Partial<Record<ClinicalDataQueryKey, ClinicalDataQueryStatus>>,
): string {
  if (keys.length === 0) return 'patient-context'
  const found = keys
    .map((key) => statuses[key] ? `${key}=${statuses[key]!.state}` : null)
    .filter((value): value is string => !!value)
  return found.length > 0 ? found.join(',') : 'local/imported-or-not-reported'
}

function hasQueryIssue(
  keys: ClinicalDataQueryKey[],
  statuses: Partial<Record<ClinicalDataQueryKey, ClinicalDataQueryStatus>>,
): boolean {
  return keys.some((key) => {
    const state = statuses[key]?.state
    return !!state && state !== 'ok' && state !== 'empty'
  })
}

function reportCount(source: CoverageSource, group: 'lab' | 'imaging'): number {
  return (source.diagnosticReports ?? []).filter((report) => {
    return group === 'lab'
      ? inferGroupFromCategory(report.category) === 'lab'
      : inferGroupFromDiagnosticReport(report) === 'imaging'
  }).length
}

function reportDates(source: CoverageSource, group: 'lab' | 'imaging'): Array<string | undefined> {
  return (source.diagnosticReports ?? [])
    .filter((report) => group === 'lab'
      ? inferGroupFromCategory(report.category) === 'lab'
      : inferGroupFromDiagnosticReport(report) === 'imaging')
    .map((report) => report.effectiveDateTime ?? report.issued)
}

/** The days the included records fall on — each day when they are few
 *  ("2025-05-18, 2026-10-14, 2026-11-17"), else the first and last with the
 *  number of days that hold a record; the days between are not claimed.
 *  Exported for testing. */
export function includedDays(dates: Array<string | undefined>): string | null {
  const days = [...new Set(dates
    .map((date) => /^\d{4}-\d{2}-\d{2}/.exec(date ?? '')?.[0])
    .filter((day): day is string => !!day))].sort()
  if (days.length === 0) return null
  return days.length <= 8
    ? days.join(', ')
    : `${days[0]}..${days[days.length - 1]} (${days.length} recorded days)`
}

function localIsoDay(nowMs: number): string {
  const date = new Date(nowMs)
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}

/**
 * Deterministic retrieval/selection manifest. Every category is named, but an
 * excluded category reveals no record count. Selected rows distinguish source
 * absence, filter-empty, query failure and included data; this is the semantic
 * information that a heading-only Markdown rewrite cannot provide.
 */
export function buildClinicalContextCoverageSection(
  selection: DataSelection,
  filters: DataFilters,
  data: CoverageSource | null | undefined,
  selectedDocumentIds: string[],
  nowMs = Date.now(),
): ClinicalContextSection | null {
  if (!data) return null
  const statuses = data.resourceQueryStatus ?? {}
  const scoped = scopeClinicalDataForAi(data, selection, filters, selectedDocumentIds, nowMs)
  const sourceDocumentCount = (data.compositions?.length ?? 0) + (data.documentReferences?.length ?? 0)
  const includedDocumentCount = (scoped.compositions?.length ?? 0) + (scoped.documentReferences?.length ?? 0)
  const rows: CoverageRow[] = [
    { label: 'Patient Information', selected: selection.patientInfo, sourceCount: 1, includedCount: selection.patientInfo ? 1 : 0, queryKeys: [] },
    { label: 'Problem List', selected: selection.problemList, sourceCount: data.conditions?.length ?? 0, includedCount: scoped.conditions?.length ?? 0, queryKeys: ['Condition'], includedDates: (scoped.conditions ?? []).map((c) => c.recordedDate ?? c.onsetDateTime) },
    { label: 'Vital Signs', selected: selection.vitalSigns, sourceCount: data.vitalSigns?.length ?? 0, includedCount: scoped.vitalSigns?.length ?? 0, queryKeys: ['Observation:vital-signs'], includedDates: (scoped.vitalSigns ?? []).map((o) => o.effectiveDateTime) },
    { label: 'Advance Directives', selected: selection.advanceDirectives, sourceCount: data.consents?.length ?? 0, includedCount: scoped.consents?.length ?? 0, queryKeys: ['Consent'] },
    { label: 'Medical Devices', selected: selection.medicalDevices, sourceCount: data.devices?.length ?? 0, includedCount: scoped.devices?.length ?? 0, queryKeys: ['Device'] },
    { label: 'Care Plans', selected: selection.carePlans, sourceCount: data.carePlans?.length ?? 0, includedCount: scoped.carePlans?.length ?? 0, queryKeys: ['CarePlan'], includedDates: (scoped.carePlans ?? []).map((plan) => plan.period?.start ?? plan.created) },
    { label: 'Visits', selected: selection.encounters, sourceCount: data.encounters?.length ?? 0, includedCount: scoped.encounters?.length ?? 0, queryKeys: ['Encounter'], includedDates: (scoped.encounters ?? []).map((e) => e.period?.start) },
    {
      label: 'Lab Results',
      selected: selection.labReports,
      sourceCount: reportCount(data, 'lab') + selectLabOrphanObservations(data).length,
      includedCount: reportCount(scoped, 'lab') + selectLabOrphanObservations(scoped).length,
      queryKeys: ['DiagnosticReport', 'Observation'],
      includedDates: [...reportDates(scoped, 'lab'), ...selectLabOrphanObservations(scoped).map((o) => o.effectiveDateTime)],
    },
    {
      label: 'Imaging',
      selected: selection.imagingReports,
      sourceCount: reportCount(data, 'imaging') + (data.imagingStudies?.length ?? 0),
      includedCount: reportCount(scoped, 'imaging') + (scoped.imagingStudies?.length ?? 0),
      queryKeys: ['DiagnosticReport', 'ImagingStudy'],
      includedDates: [...reportDates(scoped, 'imaging'), ...(scoped.imagingStudies ?? []).map((study) => study.started)],
    },
    { label: 'Procedures', selected: selection.procedures, sourceCount: data.procedures?.length ?? 0, includedCount: scoped.procedures?.length ?? 0, queryKeys: ['Procedure'], includedDates: (scoped.procedures ?? []).map((p) => p.performedDateTime ?? p.performedPeriod?.start) },
    { label: 'Other Observations', selected: selection.observations, sourceCount: selectOtherObservations(data).length, includedCount: selectOtherObservations(scoped).length, queryKeys: ['Observation'], includedDates: selectOtherObservations(scoped).map((o) => o.effectiveDateTime) },
    { label: 'Medications', selected: selection.medications, sourceCount: data.medications?.length ?? 0, includedCount: scoped.medications?.length ?? 0, queryKeys: ['MedicationRequest', 'MedicationStatement'], includedDates: (scoped.medications ?? []).map((m) => m.authoredOn) },
    { label: 'Allergies', selected: selection.allergies, sourceCount: data.allergies?.length ?? 0, includedCount: scoped.allergies?.length ?? 0, queryKeys: ['AllergyIntolerance'] },
    { label: 'Immunizations', selected: selection.immunizations, sourceCount: data.immunizations?.length ?? 0, includedCount: scoped.immunizations?.length ?? 0, queryKeys: ['Immunization'], includedDates: (scoped.immunizations ?? []).map((i) => i.occurrenceDateTime) },
    { label: 'Documents', selected: selection.documents, sourceCount: sourceDocumentCount, includedCount: includedDocumentCount, queryKeys: ['Composition', 'DocumentReference'], includedDates: [...(scoped.compositions ?? []), ...(scoped.documentReferences ?? [])].map((d) => d.date) },
  ]
  const sdkMetadata = data.sourceMetadata?.source === 'health-bank-sdk-json'
    ? data.sourceMetadata
    : null
  const sdkAudit = sdkMetadata
    ? sdkPreservesDistinctSameDayLabResults(sdkMetadata.converterVersion)
      ? `SDK conversion audit: converter_version=${sdkMetadata.converterVersion}; evidence_qualified_lab_duplicates_merged=${sdkMetadata.labDuplicateMerge.mergedCount}; same_day_distinct_value_groups_preserved=${sdkMetadata.labDuplicateMerge.conflictingValueGroupCount}; inferred_lab_units=${sdkMetadata.unitInference.inferredCount}; unresolved_lab_units=${sdkMetadata.unitInference.unresolvedCount}; unit_policy=${sdkMetadata.unitInference.policyVersion}.`
      : `SDK conversion audit: converter_version=${sdkMetadata.converterVersion}; legacy_same_day_lab_rows_merged=${sdkMetadata.labDuplicateMerge.mergedCount}; distinct_value_groups_potentially_dropped=${sdkMetadata.labDuplicateMerge.conflictingValueGroupCount}; inferred_lab_units=${sdkMetadata.unitInference.inferredCount}; unresolved_lab_units=${sdkMetadata.unitInference.unresolvedCount}; unit_policy=${sdkMetadata.unitInference.policyVersion}. This legacy conversion predates fail-closed preservation of distinct same-day results; re-import the original SDK JSON with converter 0.1.3 or later before relying on laboratory completeness.`
    : ''

  return {
    title: 'Data Coverage Manifest',
    items: [
      // Day precision is deliberate: relative medication counts are day-level,
      // and useNow refreshes on focus. Embedding the live clock would change the
      // prompt signature and invalidate cached AI results on every tab focus.
      `Export metadata: generated_at=${localIsoDay(nowMs)}; contains_phi=possible; deidentified=false. Direct-identifier masking is not guaranteed full de-identification.`,
      'Counts are FHIR source records before display grouping; status distinguishes exclusion, source absence, filtered-empty data, included data, and unavailable queries.',
      'When included_records is lower than source_records, that category has records that are not supplied here (included_dates lists the days the supplied ones fall on). A result, visit or medicine that is not found among the supplied records cannot be taken as not having occurred in that period; what the supplied records do show is reported as usual.',
      ...(sdkMetadata ? [
        'Source boundary: converted locally from Health Bank SDK JSON. The SDK provides no reliably mappable structured patient name, birth date, sex, or age fields, but full-text imaging/pathology reports may contain this personal information. The converter does not infer Patient demographics from report text. Medication dosage, laboratory source units, laboratory abnormal flags, and complete diagnostic-report categories are not provided; outpatient and emergency claims are not distinguishable. Do not infer absent structured fields or treat report-text demographics as verified Patient fields.',
        sdkAudit,
      ] : []),
      ...rows.map((row) => {
        if (!row.selected) return `${row.label}: status=excluded`
        const query = stateText(row.queryKeys, statuses)
        // Owner, 2026-12-03: a summary read 27 of 112 lab records and wrote
        // "no thyroid test in 2026". A partial row says which days it holds.
        const days = row.includedCount > 0 && row.includedCount < row.sourceCount ? includedDays(row.includedDates ?? []) : null
        const dates = days ? `; included_dates=${days}` : ''
        if (hasQueryIssue(row.queryKeys, statuses)) {
          return `${row.label}: status=unavailable; source_records=${row.sourceCount}; included_records=${row.includedCount}; query=${query}${dates}`
        }
        const status = row.sourceCount === 0
          ? 'no-source-records'
          : row.includedCount === 0
            ? 'filtered-empty'
            : 'included'
        return `${row.label}: status=${status}; source_records=${row.sourceCount}; included_records=${row.includedCount}; query=${query}${dates}`
      }),
    ],
  }
}
