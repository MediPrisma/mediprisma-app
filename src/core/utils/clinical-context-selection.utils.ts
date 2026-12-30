import type { DataFilters, TimeRange } from '@/src/core/entities/clinical-context.entity'
import { makeTimeRangeTest } from '@/src/core/utils/date-filter.utils'
import { floorStartDay } from '@/src/core/utils/first-visit-floors'
import {
  isChronicMedicationRecord,
  isLapsedDispensing,
  isMedicationCurrentlyInUse,
  isParsableDay,
} from '@mediprisma/clinical-data'


// The supply window moved to @mediprisma/clinical-data, shared with the
// outpatient assistant and vghtpe-ddi-check.
export {
  normalizeClinicalStatus,
  durationToDays,
  medicationRecordedTreatmentEnd,
  medicationRefillDispenseDay,
  medicationSupplyStart,
  medicationExpectedStartTimestamp,
  medicationExpectedEndTimestamp,
  medicationExpectedEnd,
  medicationFillEnd,
} from '@mediprisma/clinical-data'

// Whether a record is still in use moved to @mediprisma/clinical-data too.
export {
  assessMedicationCurrentness,
  isMedicationCurrentlyInUse,
  isMedicationCurrentnessUncertain,
  isChronicMedicationRecord,
  isLapsedDispensing,
  type MedicationCurrentnessAssessment,
  type MedicationCurrentnessBasis,
} from '@mediprisma/clinical-data'

/** What the medication scope kept, split into the records the saved filters
 *  selected and the recently-dispensed ones the latest-known floor added.
 *  Consumers that must LABEL the two differently (the AI medication section)
 *  read this; everything else takes the flat list below. */
export interface MedicationSelection {
  /** Records the saved filters selected on their own. */
  selected: any[]
  /** Lapsed records the floor added because too few medicines are current. */
  floor: any[]
}

export function selectMedicationRecords(
  medications: any[],
  filters: Partial<DataFilters> | undefined,
  clinicalData: { encounters?: any[] } | null | undefined,
  nowMs: number,
  windowNowMs: number = nowMs,
): MedicationSelection {
  const chronic = filters?.medicationChronic ?? 'all'
  const timeRange = filters?.medicationTimeRange ?? 'all'
  const inWindow = makeTimeRangeTest(timeRange, clinicalData, windowNowMs)

  const selected = medications.filter((medication) => {
    if (chronic === 'chronic' && !isChronicMedicationRecord(medication)) return false
    if (chronic === 'acute' && isChronicMedicationRecord(medication)) return false
    const date = medication?.authoredOn || medication?.effectiveDateTime
    if (!inWindow(date)) return false
    if (filters?.medicationStatus === 'active' && !isMedicationCurrentlyInUse(medication, nowMs)) return false
    return true
  })
  if (filters?.medicationStatus !== 'active' || selected.length >= MEDICATION_FLOOR_MIN_CURRENT) {
    return { selected, floor: [] }
  }
  // Latest-known floor: when every supply window has lapsed (a chemotherapy
  // patient between cycles, a quiet half-year) the "使用中" view would hand the
  // AI an empty medicine list, which reads as "takes nothing". Fill up to the
  // floor with the most recently dispensed distinct medicines inside the
  // milestone horizon; both lanes mark them as lapsed.
  const newest = medications
    .map((medication) => String(medication?.authoredOn || medication?.effectiveDateTime || '').slice(0, 10))
    .filter(isParsableDay)
    .sort()
    .at(-1)
  const floorStart = floorStartDay(newest, MILESTONE_ENCOUNTER_FLOOR_DAYS)
  if (!floorStart) return { selected, floor: [] }
  const present = new Set(selected)
  const seenNames = new Set(selected.map(medicationDisplayName))
  // Only what was dispensed and has run out may be presented as lapsed: a
  // current medicine the 急慢性 filter left out stays out, and a record with no
  // supply estimate is unknown, not ended.
  const lapsed = medications
    .filter((medication) => !present.has(medication)
      && !(chronic === 'chronic' && !isChronicMedicationRecord(medication))
      && !(chronic === 'acute' && isChronicMedicationRecord(medication))
      && isLapsedDispensing(medication, nowMs)
      && String(medication?.authoredOn || medication?.effectiveDateTime || '').slice(0, 10) >= floorStart)
    .sort((a, b) => String(b?.authoredOn || b?.effectiveDateTime || '').localeCompare(String(a?.authoredOn || a?.effectiveDateTime || '')))
  const floor: any[] = []
  for (const medication of lapsed) {
    const name = medicationDisplayName(medication)
    if (!name || seenNames.has(name)) continue
    seenNames.add(name)
    floor.push(medication)
    if (floor.length >= MEDICATION_FLOOR_RECENT_COUNT) break
  }
  return { selected, floor }
}

export function filterMedicationRecords(
  medications: any[],
  filters: Partial<DataFilters> | undefined,
  clinicalData: { encounters?: any[] } | null | undefined,
  nowMs: number,
  windowNowMs: number = nowMs,
): any[] {
  const { selected, floor } = selectMedicationRecords(medications, filters, clinicalData, nowMs, windowNowMs)
  return floor.length > 0 ? [...selected, ...floor] : selected
}

/** Below this many current medicines the recent-medicine floor engages. */
export const MEDICATION_FLOOR_MIN_CURRENT = 5
/** How many recently dispensed (lapsed) medicines the floor adds at most. */
export const MEDICATION_FLOOR_RECENT_COUNT = 10

function medicationDisplayName(medication: any): string {
  const text = medication?.medicationCodeableConcept?.text
    || medication?.medicationCodeableConcept?.coding?.[0]?.display
    || medication?.medicationReference?.display
    || ''
  return String(text).toLowerCase().replace(/\s+/g, ' ').trim()
}

export function procedureDate(procedure: any): string | undefined {
  return procedure?.performedDateTime || procedure?.performedPeriod?.end || procedure?.performedPeriod?.start
}

export function filterProcedureRecords(
  procedures: any[],
  filters: Partial<DataFilters> | undefined,
  clinicalData: { encounters?: any[] } | null | undefined,
  nowMs?: number,
): any[] {
  const inWindow = makeTimeRangeTest(filters?.procedureTimeRange ?? 'all', clinicalData, nowMs)
  let filtered = procedures.filter((procedure) => inWindow(procedureDate(procedure)))
  if (filters?.procedureVersion !== 'latest') return filtered

  const latestByName = new Map<string, any>()
  for (const procedure of filtered) {
    const name = procedure?.code?.text || procedure?.code?.coding?.[0]?.display || 'Procedure'
    const existing = latestByName.get(name)
    if (!existing || (procedureDate(procedure) || '') > (procedureDate(existing) || '')) {
      latestByName.set(name, procedure)
    }
  }
  filtered = [...latestByName.values()]
  return filtered
}

/** Admissions and emergency visits stay citable for this long however narrow
 *  the saved visit window is. The default 6-month window exists to keep routine
 *  outpatient/pharmacy rows out of the prompt; it was silently dropping the
 *  one admission whose claim codes carried the anticoagulant history. */
export const MILESTONE_ENCOUNTER_FLOOR_DAYS = 730

function isMilestoneEncounter(encounter: any): boolean {
  const cls = encounter?.class
  const code = String(cls?.code ?? cls?.coding?.[0]?.code ?? '').trim().toUpperCase()
  const display = `${cls?.display ?? ''} ${cls?.text ?? ''} ${cls?.coding?.[0]?.display ?? ''}`
  if (['IMP', 'ACUTE', 'NONAC', 'SS', 'EMER'].includes(code)) return true
  return /住院|急診|inpatient|emergency/i.test(display)
}

export function filterEncounterRecords(
  encounters: any[],
  range: TimeRange,
  clinicalData: { encounters?: any[] } | null | undefined,
  nowMs?: number,
): any[] {
  const inWindow = makeTimeRangeTest(range, clinicalData, nowMs)
  const inMilestoneFloor = makeTimeRangeTest('all', clinicalData, nowMs)
  const newest = [...(clinicalData?.encounters ?? encounters)]
    .map((encounter) => String(encounter?.period?.start ?? ''))
    .filter(isParsableDay)
    .sort()
    .at(-1)
  const floorStart = floorStartDay(newest, MILESTONE_ENCOUNTER_FLOOR_DAYS)
  const keptByFloor = (encounter: any): boolean => {
    if (!floorStart || !isMilestoneEncounter(encounter)) return false
    const start = String(encounter?.period?.start ?? '').slice(0, 10)
    return Boolean(start) && start >= floorStart && inMilestoneFloor(encounter?.period?.start)
  }
  return [...encounters]
    .filter((encounter) => range === 'all' || inWindow(encounter?.period?.start) || keptByFloor(encounter))
    .sort((a, b) => (b?.period?.start || '').localeCompare(a?.period?.start || ''))
}
