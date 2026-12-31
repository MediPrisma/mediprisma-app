import { nhiOrderCode } from '@/src/shared/utils/nhi-order-code'
import { FHIR_SYSTEMS } from '@/src/shared/constants/fhir-systems.constants'
import { isNhiAuthorityDisplay } from '@/src/shared/utils/observation-provenance.utils'

const REPORT_INSTANCE_TIME_URL =
  'https://cloud-wildcatch.invalid/fhir/StructureDefinition/medcloud-source-report-instance-time'

// The main hospital only: how its branches label the two formulas is unverified.
// MediCloud may append the visit type: 「臺北榮總;門診」.
const VGHTPE_NAME = /^[臺台]北榮(?:總|民總醫院)(?:;.*)?$/

const sourceName = (observation: any): string =>
  (typeof observation?.code?.text === 'string' ? observation.code.text : '')
    .normalize('NFKC').replace(/\s+/g, '').toUpperCase()

/** Rows of one 臺北榮總 creatinine report in 雲端病歷 share this key. */
function creatinineReportKey(observation: any): string | null {
  const day = typeof observation?.effectiveDateTime === 'string'
    ? observation.effectiveDateTime.slice(0, 10) : ''
  if (!day || nhiOrderCode(observation) !== '09015C') return null
  const reportTime = observation.extension
    ?.find((extension: any) => extension?.url === REPORT_INSTANCE_TIME_URL)?.valueString
  // Only 雲端病歷 writes this time, so it is also what marks the row as its:
  // the medcloud-source-system extension sits on its history rows alone, never
  // on these detail rows (lab report LDR-20261231-78186855).
  // Without a report time, two reports of one day cannot be told apart.
  if (typeof reportTime !== 'string' || Number.isNaN(Date.parse(reportTime))) return null
  const institution = observation.performer
    ?.map((performer: any) => (typeof performer?.display === 'string' ? performer.display : '').normalize('NFKC').replace(/\s+/g, ''))
    .find((display: string) => display && !isNhiAuthorityDisplay(display))
  if (!institution || !VGHTPE_NAME.test(institution)) return null
  return `${day}|${reportTime}`
}

/**
 * 臺北榮總 prints two eGFR results on one creatinine report: 「eGFR(M)」 (MDRD)
 * and 「eGFR(EPI)」. 雲端病歷 receives the second as a bare 「eGFR」 with no LOINC
 * (lab report LDR-20261224-A2FACE39), which the bare-eGFR convention keys as
 * MDRD, so two formulas shared one column.
 *
 * Returns the bare rows that sit beside an 「eGFR(M)」 on the same report. A bare
 * 「eGFR」 on its own, or from any other hospital, keeps the convention.
 */
export function vghtpeCkdEpiRows(observations: readonly any[]): ReadonlySet<unknown> {
  const bare: Array<{ observation: any; key: string }> = []
  const mdrdReports = new Set<string>()
  for (const observation of observations) {
    const name = sourceName(observation)
    if (name !== 'EGFR' && name !== 'EGFR(M)') continue
    const key = creatinineReportKey(observation)
    if (!key) continue
    if (name === 'EGFR(M)') mdrdReports.add(key)
    else if (!observation.code.coding?.some((coding: any) => coding?.system === FHIR_SYSTEMS.LOINC)) {
      bare.push({ observation, key })
    }
  }
  return new Set(bare.filter(({ key }) => mdrdReports.has(key)).map(({ observation }) => observation))
}
