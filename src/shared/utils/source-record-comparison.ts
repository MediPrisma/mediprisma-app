// The provenance fields and the prescription identifier comparisons moved to @mediprisma/clinical-data
// with the medication matching (mediprisma-ai-assistant#435).
export { SOURCE_EVIDENCE_FIELDS, sharedPrescriptionIdentifier, conflictingSourceIdentifier } from '@mediprisma/clinical-data'

// The comparison record shape is shared through @mediprisma/clinical-data.
import type { SourceRecordComparison } from '@mediprisma/clinical-data'
export type { SourceRecordComparison }

export function sourceComparisonNarrative(record: { _sourceRecordComparison?: SourceRecordComparison }): string | undefined {
  const comparison = record._sourceRecordComparison
  if (!comparison) return undefined
  return comparison.status !== 'confirmed'
    ? 'Hospital records determine the displayed and decision facts for matched hospital/cloud groups. Preserve distinct hospital orders and never add cloud-copy quantities. Other source records are audit evidence; do not request source reconciliation from the user.'
    : 'Hospital and MediCloud copies confirmed by a shared prescription identifier; original source records retained.'
}

export function summarizeSourceComparisons(records: readonly { id: string; _sourceRecordComparison?: SourceRecordComparison }[]) {
  const groups = new Set<string>(), unconfirmed = new Set<string>()
  for (const [index, record] of records.entries()) {
    const comparison = record._sourceRecordComparison
    const key = comparison ? [...comparison.references].sort().join('|') : `record:${record.id || index}`
    groups.add(key)
    if (comparison && comparison.status !== 'confirmed') unconfirmed.add(key)
  }
  return { sourceRecordCount: records.length, comparisonGroupCount: groups.size, unconfirmedGroupCount: unconfirmed.size }
}

export function sharedEncounterIdentifier(left: any, right: any): boolean {
  const isVisit = (identifier: any) => identifier.type?.coding?.some((coding: any) =>
    coding.system === 'http://terminology.hl7.org/CodeSystem/v2-0203' && coding.code === 'VN')
  return (left.identifier ?? []).some((identifier: any) => identifier.system && identifier.value && isVisit(identifier)
    && (right.identifier ?? []).some((other: any) => other.system === identifier.system && other.value === identifier.value && isVisit(other)))
}

/** View projection only. Both source Encounters stay in the clinical graph. */
export function projectEncounterComparisons<T extends Record<string, any>>(encounters: readonly T[]): T[] {
  const byReference = new Map(encounters.map((visit) => [`Encounter/${visit.id}`, visit]))
  const consumed = new Set<string>()
  const result: T[] = []
  for (const visit of encounters) {
    if (consumed.has(visit.id)) continue
    const comparison: SourceRecordComparison | undefined = visit._sourceRecordComparison
    const sources = comparison?.references.map((reference) => byReference.get(reference)).filter(Boolean) as T[] | undefined
    if (!sources || comparison?.references.length !== 2 || sources.length !== 2 || sources.some((source) => consumed.has(source.id))) {
      result.push(comparison ? { ...visit, _comparisonEncounterIds: comparison.status === 'confirmed'
        ? comparison.references.map(reference => reference.split('/').pop()) : [visit.id] } : visit); continue
    }
    // The reconciler writes the hospital first. Keep its clinical detail;
    // Chinese wording is selected separately by system-aware ICD lookup.
    const [hospital, cloud] = sources
    const union = (field: string) => [...(hospital[field] ?? []), ...(cloud[field] ?? [])]
      .filter((item, index, all) => all.findIndex((other) => JSON.stringify(item) === JSON.stringify(other)) === index)
    result.push({ ...cloud, ...hospital,
      reasonCode: [...(cloud.reasonCode ?? []), ...(hospital.reasonCode ?? [])], diagnosis: union('diagnosis'), participant: union('participant'),
      _comparisonEncounterIds: sources.map((source) => source.id),
    })
    sources.forEach((source) => consumed.add(source.id))
  }
  return result
}
