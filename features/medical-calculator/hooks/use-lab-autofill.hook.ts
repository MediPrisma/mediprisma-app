import { excludeUnresolvedDecisionVariants } from '@/src/core/utils/clinical-variant-inputs'
// useLabAutofill — resolves calculator input sources against the current
// patient's most-recent observations + demographics.
//
// Lab analytes resolve through the shared canonical layer (getAnalyteCanonicalKey),
// the same one the cumulative report uses, so cross-institution name/LOINC
// variants collapse correctly. Weight/height/blood-pressure are vital signs that
// live outside the canonical lab map, so they're matched by LOINC directly.
// Blood pressure arrives as a panel (LOINC 85354-9) whose systolic/diastolic
// values live in `component[]`, so components are indexed too.

import { useEffect, useMemo } from 'react'
import { useClinicalData } from '@/src/application/hooks/clinical-data/use-clinical-data-query.hook'
import { usePatient } from '@/src/application/hooks/patient/use-patient-query.hook'
import { getAnalyteCanonicalKey, canonicalKeyFromLoinc } from '@voho0000/clinical-lab-normalization/canonical'
import { buildClinicalSelects, type ClinicalSelectKey, type ClinicalSelectValue } from '../hfpef-clinical-autofill'
import { buildEchoAutofill } from '../echo-autofill'
import { doacPatientSelects, type LabObservation } from '../doac-patient-autofill'
import { hasBledSelects } from '../has-bled-autofill'
import { ageBpSelects } from '../age-bp-autofill'
import { timiSelects } from '../timi-autofill'
import { NOT_ASSESSED, useClinicVitals, useClinicVitalsStore, type ClinicVitals, type MeasuredEntry } from '@/features/clinical-decision-support/stores/clinic-vitals.store'
import { convertToBase } from '../units'
import { dualSpecimenAnalyte, specimenEvidence } from '@/src/shared/utils/specimen-evidence'
import { isPediatricEgfr } from '@/src/shared/utils/lab-pivot.utils'
import type { DiagnosticReportEntity, MedicationEntity, ConditionEntity, EncounterEntity } from '@/src/core/entities/clinical-data.entity'
import type { AutofillSource, VitalKind } from '../types'

export interface AutofillValue {
  value: number
  unit: string
  /** effectiveDateTime of the source observation (ISO), for the "from <date>" hint. */
  date: string
  /** True when the analyte identity came from a LOINC code (trusted); false when
   *  it was matched only by display name/text (fuzzier — the unit-dimension
   *  safety gate in resolveInput applies). Absent = trusted (LOINC/vital/demo). */
  viaLoinc?: boolean
  /** Source-report provenance (for the "來源" line + jump-to-report). */
  testName?: string // the source report's test name (code.text / coding display)
  loinc?: string // the LOINC code that identified it (if any)
  facility?: string // performing lab / institution (performer[0].display)
  resourceType?: 'Observation' | 'DiagnosticReport'
  obsId?: string // FHIR Observation.id, for navigating to the source report
}

export interface Autofill {
  /** The whole chart has loaded without error; only then may a missing answer be presumed absent. */
  recordLoaded?: boolean
  clinicalSelects?: Partial<Record<ClinicalSelectKey, ClinicalSelectValue>>
  resolve: (source?: AutofillSource) => AutofillValue | undefined
  sex?: string
}

/** Minimal shape of an observation (or one of its components) we read. */
interface CodeHolder {
  code?: { text?: string; coding?: Array<{ code?: string; display?: string; system?: string }> }
  valueQuantity?: { value?: number; unit?: string }
}
interface ObsLike extends CodeHolder {
  id?: string
  effectiveDateTime?: string
  specimen?: { display?: string }
  performer?: Array<{ display?: string }>
  component?: CodeHolder[]
}

/** Source-report provenance carried by an obs down to its components. */
interface ObsMeta { obsId?: string; facility?: string }

/** Pull the display name + LOINC code off a code holder (obs or component). */
function readCodeProvenance(holder: CodeHolder): { testName?: string; loinc?: string } {
  const codings = holder.code?.coding ?? []
  const loinc = codings.find((c) => /loinc/i.test(c.system ?? ''))?.code ?? codings.find((c) => c?.code)?.code
  const testName = holder.code?.text || codings.find((c) => c.display)?.display || undefined
  return { testName, loinc }
}

/** Keep the latest (by effectiveDateTime) of two candidates. */
function keepLatest(cur: AutofillValue | undefined, next: AutofillValue): AutofillValue {
  if (!cur) return next
  return next.date > cur.date ? next : cur
}

/** Classify an Observation.specimen.display into blood vs urine (or undefined). */
function normSpecimen(display: string | undefined): 'blood' | 'urine' | 'other' | undefined {
  if (!display) return undefined
  const d = display.toLowerCase()
  if (/urin|尿/.test(d)) return 'urine'
  if (/blood|serum|plas/.test(d)) return 'blood'
  return 'other'
}

/** A row with no specimen field whose own name says it is urine ("Urine
 *  Creatinine", "尿液肌酸酐"). The canonical layer keys these the same as the
 *  serum analyte, so the name is the only thing separating them. */
function namedAsUrine(holder: CodeHolder): boolean {
  const names = [holder.code?.text, ...(holder.code?.coding ?? []).map((c) => c?.display)]
  return names.some((n) => !!n && /urin|尿液/i.test(n))
}

/** Creatinine's own names say urine in more ways (「尿中肌酸酐」, "Creatinine (U)",
 *  "U-Crea", 24 h); read them as the reports do. */
function creatinineNamedAsUrine(holder: CodeHolder): boolean {
  const names = [holder.code?.text, ...(holder.code?.coding ?? []).map((c) => c?.display)]
  return namedAsUrine(holder) || names.some((text) => !!text && specimenEvidence({ code: { text } }, null) === 'urine')
}

/** Whether a creatinine row not marked urine is stated to be serum: its code
 *  is 2160-0 (serum or plasma), or its specimen label says blood (「血清」).
 *  Only under a plain creatinine name (Crea, 「肌酸酐、血」): any other wording
 *  ("Creatinine 24 hours", a clearance) may be another specimen or test, and
 *  keeps the rank it has without this. */
function statedSerumCreatinine(holder: CodeHolder, specimenDisplay: string | undefined): boolean {
  const codings = holder.code?.coding ?? []
  const names = [holder.code?.text, ...codings.filter((c) => c?.code !== '2160-0').map((c) => c?.display)].filter(Boolean)
  if (!names.every((text) => dualSpecimenAnalyte({ code: { text } }) === 'CREA')) return false
  return codings.some((c) => c?.code === '2160-0')
    || specimenEvidence({ specimen: { display: specimenDisplay } }, null) === 'blood'
}

/** Urine albumin concentration → mg/L (the numerator unit for ACR mg/g). */
function albuminToMgL(value: number, unit: string): number | undefined {
  switch (unit.toLowerCase().replace('µ', 'u')) {
    case 'mg/l': return value
    case 'mg/dl': return value * 10
    case 'g/l': return value * 1000
    case 'ug/ml': case 'mcg/ml': return value // µg/mL ≡ mg/L
    default: return undefined
  }
}
/** Urine creatinine concentration → g/L (the denominator unit for ACR mg/g). */
function urineCreatinineToGL(value: number, unit: string): number | undefined {
  switch (unit.toLowerCase().replace('µ', 'u')) {
    case 'mg/dl': return value * 0.01
    case 'mg/l': return value * 0.001
    case 'g/l': return value
    case 'mmol/l': return value * 0.11312 // creatinine MW 113.12 g/mol
    case 'umol/l': return value * 0.00011312
    default: return undefined
  }
}

/** Classify a vital by display name/text ONLY — a fallback for FHIR that omits
 *  the vital's LOINC (LOINC-matched vitals already resolve via byLoinc). */
function classifyVitalByName(holder: CodeHolder): VitalKind | undefined {
  const text = (holder.code?.text || holder.code?.coding?.[0]?.display || '').toLowerCase()
  if (!text) return undefined
  if (/systolic|收縮壓/.test(text)) return 'sbp'
  if (/body\s*weight|體重|^weight$/.test(text)) return 'weight'
  if (/body\s*height|身高|^height$/.test(text)) return 'height'
  if (/waist\s*(circumference)?|腰圍/.test(text)) return 'waist'
  return undefined
}
/** Unit-dimension safety gate for a NAME-matched vital: only accept a value
 *  whose unit fits the vital, so a mislabelled row can't be mis-filled. */
function unitOkForVital(kind: VitalKind, unit: string): boolean {
  const u = unit.toLowerCase().replace(/[\s[\]]/g, '')
  if (kind === 'weight') return /^(kg|g|lb|lbs)$/.test(u)
  if (kind === 'height' || kind === 'waist') return /^(cm|m|in|inch|")$/.test(u)
  return /^mmhg$/.test(u) // sbp
}


// Iron studies: the canonical map names serum iron and TIBC but holds no LOINC for them.
const IRON_LOINC = '2498-4'
const TIBC_LOINC = '2500-7'
const UIBC_LOINC = '2501-5'
/**
 * Pure autofill-index builder — indexes each observation (and, for panels like
 * blood pressure, each `component`) by canonical analyte key, by LOINC code, and
 * by specimen+key. Exported so the resolution logic can be unit-tested without
 * React context. `useLabAutofill` is the thin hook wrapper.
 */
export function buildAutofill(
  observations: ObsLike[],
  demographics: { age?: number; gender?: string },
  reports: DiagnosticReportEntity[] = [],
  medications: MedicationEntity[] = [],
  now = new Date(),
  conditions: ConditionEntity[] = [],
  encounters: EncounterEntity[] = [],
): Autofill {
  const selected = excludeUnresolvedDecisionVariants({ observations, diagnosticReports: reports, medications, conditions, encounters })
  observations = selected.observations
  reports = selected.diagnosticReports
  medications = selected.medications
  conditions = selected.conditions
  encounters = selected.encounters
  const echo = buildEchoAutofill(reports, observations)
  const byCanonical: Record<string, AutofillValue> = {}
  const byLoinc: Record<string, AutofillValue> = {}
  // Same as byCanonical minus rows known to be urine — what a serum input may
  // fall back to when no row is marked blood.
  const byNonUrine: Record<string, AutofillValue> = {}
  // Keyed by `${specimen}|${canonicalKey}` (e.g. "blood|NA", "urine|CREA").
  const bySpecimen: Record<string, AutofillValue> = {}
  // The latest creatinine stated to be serum, whether or not it is marked blood.
  let serumCreatinine: AutofillValue | undefined
  // Vitals matched by display name (fallback when LOINC is absent).
  const byVital: Partial<Record<VitalKind, AutofillValue>> = {}
  // Components for deriving urine ACR when it isn't reported as a plain number.
  const microAlb: AutofillValue[] = [] // urine microalbumin (14957-5 / MALB)
  const urineCrea: AutofillValue[] = [] // urine creatinine (2161-8 / CREA+urine)

  const index = (holder: CodeHolder, specimenDisplay: string | undefined, date: string, meta: ObsMeta) => {
    const value = holder.valueQuantity?.value
    if (typeof value !== 'number' || !Number.isFinite(value)) return
    // Provenance: was the analyte identity established by a LOINC code (trusted)
    // or only by display name (fuzzier)? Drives the resolveInput safety gate.
    const viaLoinc = canonicalKeyFromLoinc(holder) != null
    const { testName, loinc } = readCodeProvenance(holder)
    const entry: AutofillValue = { value, unit: holder.valueQuantity?.unit ?? '', date, viaLoinc, testName, loinc, obsId: meta.obsId, facility: meta.facility }
    // The package keys pediatric eGFR as EGFR(M); keep it out of the adult
    // keys, as the cumulative report does.
    const key = isPediatricEgfr(holder) ? 'EGFR(PED)' : getAnalyteCanonicalKey(holder)
    if (key) byCanonical[key] = keepLatest(byCanonical[key], entry)
    const marked = normSpecimen(specimenDisplay)
    const urineByName = key === 'CREA' ? marked !== 'blood' && creatinineNamedAsUrine(holder) : !marked && namedAsUrine(holder)
    const spec = urineByName ? 'urine' : marked
    if (key === 'CREA' && spec !== 'urine' && statedSerumCreatinine(holder, specimenDisplay)) {
      serumCreatinine = keepLatest(serumCreatinine, entry)
    }
    if (key && spec !== 'urine') byNonUrine[key] = keepLatest(byNonUrine[key], entry)
    if (key && spec) {
      const sk = `${spec}|${key}`
      bySpecimen[sk] = keepLatest(bySpecimen[sk], entry)
    }
    for (const c of holder.code?.coding ?? []) {
      // A urine creatinine miscoded 2160-0 must not answer for the serum one.
      if (c?.code === '2160-0' && spec === 'urine') continue
      if (c?.code) byLoinc[c.code] = keepLatest(byLoinc[c.code], entry)
    }
    // Vital display-name fallback (only accept when the unit fits the vital).
    const vk = classifyVitalByName(holder)
    if (vk && unitOkForVital(vk, entry.unit)) byVital[vk] = keepLatest(byVital[vk], entry)
  }

  for (const obs of observations) {
    const date = obs.effectiveDateTime ?? ''
    const meta: ObsMeta = { obsId: obs.id, facility: obs.performer?.find((p) => p?.display)?.display }
    index(obs, obs.specimen?.display, date, meta)
    // Panel components (e.g. BP systolic 8480-6 / diastolic 8462-4) carry their
    // value in component[].valueQuantity, not the top-level obs.
    for (const comp of obs.component ?? []) index(comp, obs.specimen?.display, date, meta)

    // Collect the two components an ACR can be derived from (see below).
    const v = obs.valueQuantity?.value
    if (typeof v === 'number' && Number.isFinite(v)) {
      const entry: AutofillValue = { value: v, unit: obs.valueQuantity?.unit ?? '', date }
      const codes = (obs.code?.coding ?? []).map((c) => c?.code)
      const key = getAnalyteCanonicalKey(obs)
      const spec = normSpecimen(obs.specimen?.display)
      if (codes.includes('14957-5') || key === 'MALB') microAlb.push(entry)
      // Urine creatinine only — never serum (2161-8 is urine-specific; canonical
      // CREA is only accepted when the specimen is explicitly urine).
      if (codes.includes('2161-8') || (key === 'CREA' && spec === 'urine')) urineCrea.push(entry)
    }
  }

  // A row marked blood outranks an unmarked one whatever their dates. The NHI
  // cloud marks its creatinine Blood, so a newer hospital one that came with no
  // specimen lost to it and CrCl was computed from the old value. With no
  // marked row, every row that is not urine still competes by date.
  const markedCreatinine = bySpecimen['blood|CREA']
  if (markedCreatinine && serumCreatinine) bySpecimen['blood|CREA'] = keepLatest(markedCreatinine, serumCreatinine)

  // Derive urine ACR (mg/g) = urine albumin (mg/L) / urine creatinine (g/L) when
  // no ACR is reported as a plain number (Taiwan labs often report a semi-
  // quantitative ACR as text, e.g. "1+ (80)", with the numeric albumin +
  // creatinine reported separately). Only pair a microalbumin and a creatinine
  // from the SAME DAY, and use the most recent such pair.
  const hasDirectAcr = !!(bySpecimen['urine|ACR'] || byCanonical['ACR'] || byLoinc['9318-7'] || byLoinc['14959-1'])
  if (!hasDirectAcr && microAlb.length && urineCrea.length) {
    let best: AutofillValue | undefined
    for (const a of microAlb) {
      const albMgL = albuminToMgL(a.value, a.unit)
      const day = a.date.slice(0, 10)
      if (albMgL === undefined || !day) continue
      for (const c of urineCrea) {
        if (c.date.slice(0, 10) !== day) continue // same-day pairing only
        const creGL = urineCreatinineToGL(c.value, c.unit)
        if (creGL === undefined || creGL <= 0) continue
        const acr = Math.round((albMgL / creGL) * 10) / 10
        const cand: AutofillValue = { value: acr, unit: 'mg/g', date: a.date, viaLoinc: true }
        if (!best || cand.date > best.date) best = cand
      }
    }
    if (best) bySpecimen['urine|ACR'] = best
  }

  const age = demographics.age
  const sex = demographics.gender && demographics.gender !== 'unknown' && demographics.gender !== 'other'
    ? demographics.gender
    : undefined

  const resolve = (source?: AutofillSource): AutofillValue | undefined => {
    if (!source) return undefined
    switch (source.kind) {
      case 'echo': return echo[source.key]
      case 'natriuretic': {
        const hit = bySpecimen[`blood|${source.assay}`] ?? byCanonical[source.assay]
        if (!hit) return undefined
        const unit = hit.unit.toLowerCase().replace(/\s/g, '')
        if (unit !== 'pg/ml' && unit !== 'ng/l') return undefined
        return { ...hit, unit: 'pg/mL' }
      }
      case 'bmi': {
        const direct = byLoinc['39156-5']
        if (direct && /^(kg\/m[²2]|kg\/m\^2)$/.test(direct.unit)) return { ...direct, unit: 'kg/m²' }
        const weight = byLoinc['29463-7'] ?? byVital.weight
        const height = byLoinc['8302-2'] ?? byVital.height
        if (!weight || !height || !weight.date || weight.date.slice(0, 10) !== height.date.slice(0, 10)) return undefined
        const kg = convertToBase(weight.value, weight.unit, 'weight')?.value
        const cm = convertToBase(height.value, height.unit, 'height')?.value
        if (!kg || !cm || kg <= 0 || cm <= 0) return undefined
        // One decimal, as BMI is reported — not 32.847300112161506.
        return { ...weight, value: Math.round((kg / (cm / 100) ** 2) * 10) / 10, unit: 'kg/m²', testName: 'BMI（同日身高與體重）' }
      }
      case 'tibc': {
        const direct = byLoinc[TIBC_LOINC] ?? bySpecimen['blood|TIBC'] ?? byNonUrine.TIBC
        if (direct) return direct
        const iron = byLoinc[IRON_LOINC] ?? bySpecimen['blood|IRON'] ?? byNonUrine.IRON
        const uibc = byLoinc[UIBC_LOINC]
        if (!iron || !uibc || !iron.date || iron.date.slice(0, 10) !== uibc.date.slice(0, 10)) return undefined
        const fe = convertToBase(iron.value, iron.unit, 'iron')?.value
        const unbound = convertToBase(uibc.value, uibc.unit, 'iron')?.value
        if (fe === undefined || unbound === undefined || fe < 0 || unbound < 0) return undefined
        return { ...uibc, value: Math.round((fe + unbound) * 10) / 10, unit: 'µg/dL', testName: 'TIBC（同日 Fe＋UIBC）' }
      }
      case 'lab':
        // Prefer a blood-specimen match so a serum analyte never picks up a
        // same-named urine value (urine Na also canonicalises to NA); fall
        // back to rows that are not urine when none is marked blood (older
        // bundles omit the field). A urine row is never a serum value: with
        // the serum row unmarked and the urine row marked, the urine
        // creatinine used to fill eGFR and CrCl.
        for (const code of source.loinc ?? []) {
          if (byLoinc[code]) return byLoinc[code]
        }
        for (const k of source.keys) {
          if (bySpecimen[`blood|${k}`]) return bySpecimen[`blood|${k}`]
        }
        for (const k of source.keys) {
          if (byNonUrine[k]) return byNonUrine[k]
        }
        return undefined
      case 'labSpecimen':
        // Authoritative specimen match first, then LOINC fallback.
        for (const k of source.keys) {
          if (bySpecimen[`${source.specimen}|${k}`]) return bySpecimen[`${source.specimen}|${k}`]
        }
        for (const code of source.loinc ?? []) {
          if (byLoinc[code]) return byLoinc[code]
        }
        return undefined
      case 'vital':
        // LOINC first (trusted); then a display-name fallback for FHIR that
        // omits the vital's LOINC (already unit-gated at index time).
        for (const code of source.loinc) {
          if (byLoinc[code]) return byLoinc[code]
        }
        if (source.vital && byVital[source.vital]) return byVital[source.vital]
        return undefined
      case 'labLoinc':
        for (const code of source.loinc) {
          if (byLoinc[code]) return byLoinc[code]
        }
        return undefined
      case 'age':
        return typeof age === 'number' ? { value: age, unit: 'y', date: '' } : undefined
      case 'sex':
        return undefined // sex is a select; handled separately via `sex`
      default:
        return undefined
    }
  }

  const doacPatient = doacPatientSelects({ observations: observations as LabObservation[], conditions, encounters, demographics: { age, gender: sex }, now })
  return {
    resolve,
    sex,
    recordLoaded: true,
    clinicalSelects: {
      ...buildClinicalSelects(reports, medications, now, conditions, encounters),
      ...doacPatient,
      ...hasBledSelects({ resolve, dialysis: doacPatient.doac_dialysis, conditions, encounters, now }),
      ...ageBpSelects({ age: typeof age === 'number' ? age : undefined, resolve }),
      ...timiSelects({ observations: observations as LabObservation[], reports, now, sex }),
      ...(typeof age === 'number' ? { ageOver65: { value: age > 65 ? 'yes' : 'no', date: '', testName: `年齡 ${age} 歲` } } : {}),
    },
  }
}

export interface LabAutofillState {
  autofill: Autofill
  /**
   * True while the patient's clinical data is still being fetched (initial
   * load or a background refresh). Consumers MUST distinguish this from a
   * settled empty result: an un-filled field during loading means "not known
   * yet", while the same blank field after loading means "this patient has no
   * such result" — and a clinician reading the second meaning into the first
   * would draw a false clinical conclusion.
   */
  isLoading: boolean
  /** Set when the fetch failed; autofill is empty for the same reason. */
  error: Error | null
  /** Re-run the clinical-data query after a failure. */
  retry: () => Promise<void>
  /** Whose chart the autofill reads, so a calculator can start over for another patient. */
  patientId?: string
}

/** The CDSS's NYHA grading as MAGGIC's option values. */
const NYHA_OPTION = { I: '1', II: '2', III: '3', IV: '4' } as const

/**
 * Adds the NYHA class the clinician graded in the CDSS to the calculators'
 * answers, so MAGGIC does not ask it a second time. 「未評估」 adds nothing.
 */
export function withCdssNyha(data: Autofill, answer: ClinicVitals['nyhaClass']): Autofill {
  if (!answer || answer.value === NOT_ASSESSED) return data
  return {
    ...data,
    clinicalSelects: {
      ...data.clinicalSelects,
      nyha: { value: NYHA_OPTION[answer.value], date: answer.modifiedAt.slice(0, 10), testName: `CDSS 門診評估：NYHA ${answer.value}` },
    },
  }
}

/** What the weight row's 來源 says for a weight added in the CDSS. */
export const CDSS_WEIGHT_SOURCE = 'CDSS 門診補登體重'

/**
 * Offers the weight the clinician added in the CDSS — with the day it was
 * measured — wherever a calculator reads the actual body weight, so a dose is
 * not computed without the weight the page already holds. The entry takes the
 * chart's place exactly as `applyClinicVitals` lets it in the CDSS, so the
 * dose table and the calculator read one weight. The other way, a weight
 * typed into a calculator is recorded by `CalculatorDetail` as today's.
 */
export function withCdssWeight(data: Autofill, entry: MeasuredEntry | undefined): Autofill {
  if (!entry || !Number.isFinite(entry.value) || entry.value <= 0 || !entry.measuredOn) return data
  const clinic: AutofillValue = { value: entry.value, unit: 'kg', date: entry.measuredOn, testName: CDSS_WEIGHT_SOURCE }
  return {
    ...data,
    resolve: (source) => (source?.kind === 'vital' && source.vital === 'weight' ? clinic : data.resolve(source)),
  }
}

export function useLabAutofill(): LabAutofillState {
  const { observations, diagnosticReports, medications, conditions, encounters, isLoading, isFetching, error, refetch } = useClinicalData()
  const { patient } = usePatient()
  // The NYHA class the clinician graded in the CDSS for this patient: the
  // calculators take it rather than ask it a second time.
  const patientId = patient?.id
  useEffect(() => {
    if (patientId) useClinicVitalsStore.getState().hydrate(patientId)
  }, [patientId])
  const clinicVitals = useClinicVitals(patientId)
  const nyhaAnswer = clinicVitals?.nyhaClass
  const clinicWeight = clinicVitals?.entries.bodyWeight

  const autofill = useMemo(
    () => {
      const data = buildAutofill(observations as ObsLike[], { age: patient?.age, gender: patient?.gender }, diagnosticReports, medications, new Date(), conditions, encounters)
      // A partially loaded chart must not infer absence before diagnoses arrive.
      if (isLoading || isFetching || error) { data.clinicalSelects = undefined; data.recordLoaded = false }
      return withCdssWeight(withCdssNyha(data, nyhaAnswer), clinicWeight)
    },
    [observations, patient, diagnosticReports, medications, conditions, encounters, isLoading, isFetching, error, nyhaAnswer, clinicWeight],
  )

  return useMemo(
    () => ({ autofill, isLoading: isLoading || isFetching, error, retry: refetch, patientId }),
    [autofill, isLoading, isFetching, error, refetch, patientId],
  )
}
