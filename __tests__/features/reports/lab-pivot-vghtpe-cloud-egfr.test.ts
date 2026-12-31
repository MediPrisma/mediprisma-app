import { buildLabPivots } from '@/src/shared/utils/lab-pivot.utils'
import { getLabRowDisplayParts } from '@/src/shared/utils/lab-analyte-display.utils'
import { buildLabTrendSeries } from '@/src/shared/utils/lab-trend.utils'
import { collectLabDataReportCandidates } from '@/features/lab-data-report/utils/build-lab-data-report'

// 臺北榮總 prints eGFR(M) and eGFR(EPI) on one creatinine report; 雲端病歷
// receives the second as a bare 「eGFR」 without a LOINC. Values are synthetic.
const SD = 'https://cloud-wildcatch.invalid/fhir/StructureDefinition/'
const NHI = 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medical-service-payment-tw'
let seq = 0
type Options = { hospital?: string; time?: string; date?: string; loinc?: string; cloud?: boolean; method?: string }
const egfr = (text: string, value: number, o: Options = {}) => ({
  resourceType: 'Observation', id: `vgh-egfr-${seq++}`, status: 'final',
  category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }],
  effectiveDateTime: o.date ?? '2026-04-04',
  specimen: { display: 'Blood' },
  performer: [{ display: o.hospital ?? '臺北榮總;門診' }],
  code: { text, coding: [...(o.loinc ? [{ system: 'http://loinc.org', code: o.loinc }] : []), { system: NHI, code: '09015C' }] },
  extension: o.cloud === false ? [] : [
    { url: `${SD}medcloud-source-system`, valueCodeableConcept: { coding: [{ code: 'nhi-medicloud' }] } },
    { url: `${SD}medcloud-source-report-instance-time`, valueString: o.time === '' ? '' : `${o.date ?? '2026-04-04'}T${o.time ?? '10:31:00'}` },
  ],
  ...(o.method ? { method: { text: o.method } } : {}),
  valueQuantity: { value },
})
const mdrd = (value: number, o: Options = {}) => egfr('eGFR(M)', value, { loinc: '77147-7', ...o })
const cells = (rows: any[], date = '2026-04-04') => {
  const chem = buildLabPivots(rows, { preferInstitutionEgfr: true }).chem.rows
  const cell = (key: string) => chem.find(row => row.testKey === key)?.values.get(date)?.value
  return { m: cell('EGFR(M)'), epi: cell('EGFR(EPI)') }
}

it.each(['臺北榮總;門診', '臺北榮總', '台北榮總;住院', '臺北榮民總醫院'])(
  'splits the two formulas of one %s report, in either order', (hospital) => {
    const rows = [mdrd(70, { hospital }), egfr('eGFR', 80, { hospital })]
    expect(cells(rows)).toEqual({ m: '70', epi: '80' })
    expect(cells([...rows].reverse())).toEqual({ m: '70', epi: '80' })
  },
)

// LDR-20261231-78186855: 雲端病歷's detail rows carry the report time and the
// module tag; only its history rows carry medcloud-source-system.
it('splits them on real detail rows, which have no medcloud-source-system', () => {
  const detail = (row: any) => ({
    ...row,
    extension: row.extension.filter((extension: any) => !extension.url.endsWith('medcloud-source-system')),
    meta: { tag: [{ system: 'https://cloud-wildcatch.invalid/fhir/CodeSystem/source-module', code: 'imue0060' }] },
  })
  expect(cells([detail(mdrd(70)), detail(egfr('eGFR', 80))])).toEqual({ m: '70', epi: '80' })
})

it.each<[string, any[], { m?: string; epi?: string }]>([
  ['no eGFR(M) on the report', [egfr('eGFR', 80)], { m: '80' }],
  ['eGFR(M) on another day', [mdrd(70, { date: '2026-03-01' }), egfr('eGFR', 80)], { m: '80' }],
  ['eGFR(M) on another report that day', [mdrd(70), egfr('eGFR', 80, { time: '15:00:00' })], { m: '70 / 80' }],
  ['another hospital', [mdrd(70, { hospital: '臺中榮總;門診' }), egfr('eGFR', 80, { hospital: '臺中榮總;門診' })], { m: '70 / 80' }],
  ['a branch hospital', [mdrd(70, { hospital: '臺北榮總桃園分院' }), egfr('eGFR', 80, { hospital: '臺北榮總桃園分院' })], { m: '70 / 80' }],
  ['eGFR(M) from another hospital', [mdrd(70, { hospital: '臺中榮總' }), egfr('eGFR', 80)], { m: '70 / 80' }],
  ['not a 雲端病歷 row', [mdrd(70, { cloud: false }), egfr('eGFR', 80, { cloud: false })], { m: '70 / 80' }],
  ['a LOINC already names the formula', [mdrd(70), egfr('eGFR', 80, { loinc: '77147-7' })], { m: '70 / 80' }],
])('keeps the bare-eGFR convention: %s', (_, rows, expected) => {
  expect(cells(rows)).toEqual({ m: undefined, epi: undefined, ...expected })
})

it.each<[string, (row: any) => any]>([
  ['missing', row => ({ ...row, extension: row.extension.slice(0, 1) })],
  ['empty', row => row],
])('does not pair rows whose report time is %s, nor hide the NHI-calculated value', (_, strip) => {
  const rows = [
    strip(mdrd(70, { time: '', hospital: '臺北榮總;門診' })),
    strip(egfr('eGFR', 80, { time: '', hospital: '臺北榮總;住院' })),
    egfr('腎絲球過濾率(新) ;(eGFR-CKD-EPI)', 81, { loinc: '62238-1', method: '健保署計算' }),
  ]
  expect(cells(rows)).toEqual({ m: '70 / 80', epi: '81' })
})

it('labels the column CKD-EPI and prefers the hospital value over the NHI-calculated one', () => {
  const rows = [
    mdrd(70), egfr('eGFR', 80),
    egfr('腎絲球過濾率(新) ;(eGFR-CKD-EPI)', 81, { loinc: '62238-1', method: '健保署計算' }),
  ]
  expect(cells(rows)).toEqual({ m: '70', epi: '80' })
  const row = buildLabPivots(rows).chem.rows.find(r => r.testKey === 'EGFR(EPI)')!
  expect(getLabRowDisplayParts(row, 'medical', 'zh-TW').name).toMatch(/CKD-EPI/)
})

it.each(['standardized', 'original'] as const)('trend and lab report agree with the table (%s names)', (nameMode) => {
  const rows = [mdrd(70), egfr('eGFR', 80), mdrd(72, { date: '2026-05-05' }), egfr('eGFR', 82, { date: '2026-05-05' })]
  const pivot = buildLabPivots(rows, { nameMode }).chem.rows
  const candidates = collectLabDataReportCandidates(rows, nameMode).candidates
  for (const [testKey, values] of [['EGFR(M)', [70, 72]], ['EGFR(EPI)', [80, 82]]] as const) {
    const row = pivot.find(r => r.testKey === testKey && r.values.size)!
    const series = buildLabTrendSeries(rows, {
      categoryId: 'chem', mapKey: row.mapKey, testKey, displayName: row.displayName, nameMode,
    })
    expect(series.points.map(point => point.value)).toEqual(values)
    expect(candidates.filter(c => c.testKey === testKey).map(c => c.observation.valueQuantity.value)).toEqual(values)
  }
})
