import { buildLabTrendSeries } from '@/src/shared/utils/lab-trend.utils'
import { resolvePinnedLab } from '@/src/shared/utils/pinned-labs'
import { labReportsCategory } from '@/src/core/categories/lab-reports.category'
import { buildLabPivots, getLabPivotTestIdentity, type LabPivot } from '@/src/shared/utils/lab-pivot.utils'
import { getAnalyteDisplayForMode, getLabRowDisplayParts } from '@/src/shared/utils/lab-analyte-display.utils'

// A urinalysis (06012C) strip reports albumin, creatinine and their ratios as
// graded categories (ACR 10 / 30 / 80 / 150 / 300 …). In the ACR / UPCR / CREA
// columns they sat beside quantitative results on one trend line, where a
// category step read as a measured change. They keep their own columns.
// Values are synthetic; row shapes follow 雲端病歷 exports.
const NHI = 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medical-service-payment-tw'
const LOCAL = 'https://cloud-wildcatch.invalid/fhir/upstream-local/CodeSystem/his-local-lab'
let seq = 0
const urine = (text: string, value: number, unit: string, coding: Array<{ system: string; code: string }>, date = '2026-04-04') => ({
  resourceType: 'Observation', id: `urine-strip-${seq++}`, status: 'final', effectiveDateTime: date,
  category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }],
  specimen: { display: 'Urine' },
  code: { text, coding },
  valueQuantity: { value, unit },
})
const strip = (local: string, value: number, unit: string, date?: string) =>
  urine(local, value, unit, [{ system: NHI, code: '06012C' }, { system: LOCAL, code: local }], date)

const cell = (pivot: LabPivot, key: string, date = '2026-04-04') =>
  pivot.rows.find(row => row.testKey === key)?.values.get(date)?.value
const row = (pivot: LabPivot, key: string) => pivot.rows.find(r => r.testKey === key)

it('gives urinalysis strip ratios, albumin and creatinine their own columns', () => {
  const pivot = buildLabPivots([
    strip('ACRatio', 150, '(mg/g Cr)'),
    strip('PCRatio', 300, '(mg/g Cr)'),
    strip('Albumin', 15, 'mg/dL'),
    strip('Creatinine', 100, 'mg/dL'),
  ]).urine
  expect(cell(pivot, 'ACR-STRIP')).toBe('150')
  expect(cell(pivot, 'UPCR-STRIP')).toBe('300')
  expect(cell(pivot, 'ALB-STRIP')).toBe('15')
  expect(cell(pivot, 'CREA-STRIP')).toBe('100')
  for (const key of ['ACR-STRIP', 'UPCR-STRIP', 'ALB-STRIP', 'CREA-STRIP']) {
    expect(row(pivot, key)?.subgroupId).toBe('strip')
  }
  expect(row(pivot, 'ACR')).toBeUndefined()
  expect(row(pivot, 'PROT/CR RATIO')).toBeUndefined()
})

it('keeps quantitative results in the ratio columns, apart from the strip', () => {
  const pivot = buildLabPivots([
    strip('ACRatio', 150, '(mg/g Cr)'),
    strip('ACRatio', 30, '(mg/g Cr)', '2026-01-04'),
    urine('Microalbumin/Creatinine Ratio', 87, 'mg/g', [{ system: 'http://loinc.org', code: '14959-1' }, { system: NHI, code: '12111C' }]),
    urine('Prot/Cr ratio', 210, 'mg/g', [{ system: 'http://loinc.org', code: '2890-2' }, { system: NHI, code: '09040C' }]),
    urine('U-CRE', 80, 'mg/dL', [{ system: 'http://loinc.org', code: '2161-8' }, { system: NHI, code: '09016C' }]),
  ]).urine
  expect(cell(pivot, 'ACR')).toBe('87')
  expect(cell(pivot, 'PROT/CR RATIO')).toBe('210')
  expect(cell(pivot, 'CREA')).toBe('80')
  expect(row(pivot, 'ACR')?.subgroupId).toBe('ratio')
  // The strip's own trend holds only strip results.
  expect([...row(pivot, 'ACR-STRIP')!.values.values()].map(c => c.value).sort()).toEqual(['150', '30'])
})

it('treats a result named semi-quantitative as a strip result', () => {
  const pivot = buildLabPivots([
    urine('微白蛋白/肌酐酸比值(半定量)', 30, 'mg/g', []),
    urine('微白蛋白(尿)(半定量)', 30, 'mg/L', [{ system: 'http://loinc.org', code: '14957-5' }]),
    urine('肌酸酐(尿液)(半定量)', 100, 'mg/dL', []),
  ]).urine
  expect(pivot.rows.filter(r => r.values.size > 0).map(r => r.testKey).sort()).toEqual(['ACR-STRIP', 'CREA-STRIP', 'MALB-STRIP'])
})

it('names the strip columns in each language', () => {
  const acr = row(buildLabPivots([strip('ACRatio', 150, '(mg/g Cr)')]).urine, 'ACR-STRIP')!
  expect(getLabRowDisplayParts(acr, 'medical', 'zh-TW').name).toBe('ACR (試紙)')
  expect(getLabRowDisplayParts(acr, 'medical', 'en').name).toBe('ACR (strip)')
})

const loinc = (code: string) => ({ system: 'http://loinc.org', code })

it.each([
  ['Albumin', '11218-5', 'ALB-STRIP', 'mg/dL'],
  ['Creatinine', '30004-6', 'CREA-STRIP', 'mg/dL'],
  ['ACRatio', '20621-9', 'ACR-STRIP', 'mg/g'],
])('places %s from both strip sources together, outside quantitative trends', (name, code, key, unit) => {
  const pivot = buildLabPivots([
    urine(name, 30, unit, [loinc(code)]),
    strip(name, 80, unit, '2026-03-03'),
  ]).urine
  expect(cell(pivot, key)).toBe('30')
  expect(cell(pivot, key, '2026-03-03')).toBe('80')
  expect(row(pivot, key)?.subgroupId).toBe('strip')
})

it('keeps urine sediment RBC in the per-HPF column across sources', () => {
  const pivot = buildLabPivots([
    urine('RBC', 2, '/HPF', [loinc('13945-1')]),
    urine('RBC', 4, '/HPF', [loinc('5808-1')], '2026-03-03'),
  ]).urine
  expect(cell(pivot, 'RBC/HPF')).toBe('2')
  expect(cell(pivot, 'RBC/HPF', '2026-03-03')).toBe('4')
})

it.each([[], [loinc('14959-1')], [loinc('14957-5'), { system: NHI, code: '12111C' }]].map(coding => ({ coding })))(
  'preserves both spot albumin and unitless Malb/Ucre ($coding)', ({ coding }) => {
    const pivot = buildLabPivots([
      urine('Microalbumin, spot urine', 4, 'mg/dL', coding.length ? [loinc('14957-5')] : []),
      urine(coding.length ? 'Malb/Ucre, URINE' : 'Malb/Ucre', 0.05, '', coding),
      urine('ACR', 50, 'mg/g', [loinc('14959-1')], '2026-03-03'),
    ]).urine
    expect(cell(pivot, 'MALB')).toBe('4')
    expect(cell(pivot, 'ACR')).toBeUndefined()
    expect(cell(pivot, 'ACR', '2026-03-03')).toBe('50')
    expect(cell(pivot, 'ACR-UNITLESS')).toBe('0.05')
    const ratio = row(pivot, 'ACR-UNITLESS')!
    expect(ratio.unit).toBeFalsy()
    expect(getLabRowDisplayParts(ratio, 'medical', 'zh-TW').name).toBe('ACR (未附單位)')
  },
)

it('keeps mass and molar Lp(a) on separate lipid rows even on the same day', () => {
  const lipid = (text: string, value: number, unit: string, code?: string) => ({
    ...urine(text, value, unit, code ? [loinc(code)] : [{ system: NHI, code: '12164B' }]),
    specimen: { display: 'Serum' },
  })
  for (const [mass, molar, coded] of [
    ['Lipoprotein(a)', 'Lipoprotein a', false],
    ['Lipoprotein a', 'Lipoprotein(a)', false],
    ['Lipoprotein(a)', 'Lipoprotein a', true],
  ] as const) {
    const pivot = buildLabPivots([
      lipid(mass, 18, 'mg/dL', coded ? '10835-7' : undefined),
      lipid(molar, 61, 'nmol/L', coded ? '43583-4' : undefined),
    ]).lipid
    expect(cell(pivot, 'LP(A)')).toBe('18')
    expect(cell(pivot, 'LP(A)-MOLAR')).toBe('61')
    expect(row(pivot, 'LP(A)')?.unit).toBe('mg/dL')
    expect(row(pivot, 'LP(A)-MOLAR')?.unit).toBe('nmol/L')
  }
})

it.each([false, true])('keeps same-day units attached in the table and AI report (reverse=%s)', reverse => {
  const observations = [
    urine('Malb/Ucre, URINE', 5, 'mg/mmol', [loinc('14957-5'), { system: NHI, code: '12111C' }]),
    urine('ACR', 44, 'mg/g', [loinc('14959-1')]),
    urine('Albumin', 30, 'mg/L', [loinc('11218-5')]),
    strip('Albumin', 15, 'mg/dL'),
    urine('Creatinine', 70, 'mg/L', [loinc('30004-6')]),
    strip('Creatinine', 90, 'mg/dL'),
    urine('ACRatio', 11, 'mg/mmol', [loinc('20621-9')]),
    strip('ACRatio', 100, 'mg/g'),
    urine('Microalbumin, spot urine', 6, 'mg/dL', []),
    urine('Microalbumin', 10, 'mg/L', [loinc('14957-5')]),
  ]
  if (reverse) observations.reverse()
  const pivot = buildLabPivots(observations).urine
  const section = labReportsCategory.getContextSection(
    observations as any, { labDepth: '8', labReportTimeRange: 'all' } as any, { observations: [] },
  )
  const items = Array.isArray(section) ? [] : section?.items ?? []
  const table = items.find(item => item.startsWith('[urine]')) ?? ''
  const [header, , values] = table.split('\n').slice(1).map(line => line.split('|').map(s => s.trim()))
  for (const [key, unit, value] of [
    ['ACR', 'mg/mmol', '5'], ['ACR', 'mg/g', '44'],
    ['ALB-STRIP', 'mg/L', '30'], ['ALB-STRIP', 'mg/dL', '15'],
    // The existing concentration conversion turns 10 mg/L into 1 mg/dL.
    ['MALB', 'mg/dL', reverse ? '1 / 6' : '6 / 1'],
    ['ACR-STRIP', 'mg/mmol', '11'], ['ACR-STRIP', 'mg/g', '100'],
    ['CREA-STRIP', 'mg/L', '70'], ['CREA-STRIP', 'mg/dL', '90'],
  ] as const) {
    const result = pivot.rows.find(r => r.testKey === key && r.unit === unit)
    expect(result?.values.get('2026-04-04')?.value).toBe(value)
    const index = header!.indexOf(`${result!.displayName} (${unit})`)
    expect(values![index]).toBe(value)
  }
})

it.each([false, true])('keeps sediment counts and lipid concentrations tied to their units (reverse=%s)', reverse => {
  const lipid = (value: number, unit: string, code?: string) => ({
    ...urine('Lipoprotein a', value, unit, code ? [loinc(code)] : [{ system: NHI, code: '12164B' }]),
    specimen: { display: 'Serum' },
  })
  const observations = [
    lipid(18, 'mg/dL', '10835-7'), lipid(61, ''), lipid(2, 'mg/L', '10835-7'),
    lipid(31, 'nmol/L', '43583-4'), lipid(28, '', '43583-4'),
    urine('RBC', 2, '/HPF', [loinc('13945-1')]),
    urine('RBC', 40, '/uL', [loinc('5808-1')]),
    urine('Creatinine', 80, 'mg/dL', [loinc('2161-8')]),
    urine('Creatinine', 11, '', [loinc('2161-8')]),
  ]
  if (reverse) observations.reverse()
  const pivots = buildLabPivots(observations)
  for (const [category, key, unit, value] of [
    ['lipid', 'LP(A)', 'mg/dL', '18'], ['lipid', 'LP(A)', 'mg/L', '2'],
    ['lipid', 'LP(A)-UNKNOWN', undefined, '61'], ['lipid', 'LP(A)-MOLAR', undefined, '28'],
    ['lipid', 'LP(A)-MOLAR', 'nmol/L', '31'],
    ['urine', 'RBC/HPF', '/HPF', '2'], ['urine', 'RBC-SED', '/uL', '40'],
    ['urine', 'CREA', 'mg/dL', '80'], ['urine', 'CREA', undefined, '11'],
  ] as const) {
    const result = pivots[category].rows.find(r => r.testKey === key && r.unit === unit)
    expect(result?.values.get('2026-04-04')?.value).toBe(value)
  }
})

it.each(['SF.Malb/Ucre', 'Malb/Ucre(STAT)', 'Ｍａｌｂ／Ｕｃｒｅ', 'Malb/Ucre value'])(
  'recognizes legacy ratio alias %s without relabeling spot concentrations', name => {
    const pivot = buildLabPivots([
      urine(name, 0.05, '', [loinc('14957-5'), { system: NHI, code: '12111C' }]),
      urine('Microalbumin', 4, 'mg/dL', [loinc('14957-5')]),
    ]).urine
    expect(cell(pivot, 'ACR-UNITLESS')).toBe('0.05')
    expect(cell(pivot, 'MALB')).toBe('4')
  },
)

it('uses the ratio code regardless of label and reads units from either range endpoint', () => {
  const range = (code: string) => ({
    ...urine('Albumin', 0, '', [loinc('11218-5')]), valueQuantity: undefined,
    valueRange: { high: { value: 20, code } },
  })
  const pivot = buildLabPivots([
    urine('Albumin/Creatinine', 0.05, '', [loinc('14959-1')]),
    range('mg/L'), range('mg/dL'),
  ]).urine
  expect(cell(pivot, 'ACR-UNITLESS')).toBe('0.05')
  expect(pivot.rows.filter(r => r.testKey === 'ALB-STRIP').map(r => r.unit).sort()).toEqual(['mg/L', 'mg/dL'])
})

it.each([false, true])('preserves urine microscopy units in both table and AI context (reverse=%s)', reverse => {
  for (const [name, code] of [
    ['WBC', '5821-4'], ['WBC', ''], ['RBC', ''], ['WBCPUS', ''],
    ['EPITH', '5787-7'], ['EPITH CELL', ''], ['SQUAMOUS EPI', ''],
    ['UROTHELIUM EPI', ''], ['RTE-RENAL TUBE', ''],
  ] as const) {
    const coding = code ? [loinc(code)] : []
    const data = [urine(name, 4, '/HPF', coding), urine(name, 70, '/uL', coding), urine(name, 15, '', coding)]
    if (reverse) data.reverse()
    const pivot = buildLabPivots(data).urine
    const section = labReportsCategory.getContextSection(
      data as any, { labDepth: '8', labReportTimeRange: 'all' } as any, { observations: [] },
    )
    const items = Array.isArray(section) ? [] : section?.items ?? []
    const table = items.find(item => item.startsWith('[urine]')) ?? ''
    const [header, , values] = table.split('\n').slice(1).map(line => line.split('|').map(s => s.trim()))
    for (const [unit, value] of [['/HPF', '4'], ['/uL', '70'], [undefined, '15']] as const) {
      const result = pivot.rows.find(r => r.unit === unit && r.values.size)
      expect(result?.values.get('2026-04-04')?.value).toBe(value)
      if (unit === '/uL') expect(result?.displayName).not.toContain('HPF')
      const index = values!.indexOf(value)
      expect(index).toBeGreaterThan(0)
      if (unit) expect(header![index]).toContain(unit)
    }
  }
})

it('keeps explicit UCUM high power fields with the same field counts', () => {
  const data = urine('RBC', 4, 'cells/HPF', [loinc('13945-1')])
  const pivot = buildLabPivots([
    { ...data, valueQuantity: { ...data.valueQuantity, system: 'http://unitsofmeasure.org', code: '/[HPF]' } },
    urine('RBC', 3, '/HPF', [loinc('5808-1')]),
  ]).urine
  expect(cell(pivot, 'RBC/HPF')).toBe('4 / 3')
  expect(row(pivot, 'RBC/HPF')?.unit).toBe('/HPF')
})

it.each(['nmol/L', ''])('single and AI Lp(a) labels reflect the actual unit "%s"', unit => {
  const obs = { ...urine('Lipoprotein a', 31, unit, [loinc('43583-4')]), specimen: { display: 'Serum' } }
  const identity = getLabPivotTestIdentity(obs, 'lipid')
  for (const label of [
    getAnalyteDisplayForMode(obs, 'medical', 'en'),
    getLabRowDisplayParts(identity, 'medical', 'en').name,
    getLabRowDisplayParts({ ...identity, originalHintKind: 'standard' }, 'medical', 'en', 'original').name,
  ]) expect(label.includes('unit missing')).toBe(!unit)
  expect(getLabRowDisplayParts({ testKey: identity.testKey, displayName: 'Lp(a)' }, 'medical', 'en').name)
    .not.toContain('unit missing')
})

it.each(['WBC', 'RBC'])('keeps existing generic urine %s pins across unit boundaries', name => {
  for (const unit of ['/HPF', '/uL', '']) {
    const data = [urine(name, 13, unit, [])]
    const pivots = buildLabPivots(data)
    const identity = getLabPivotTestIdentity(data[0], 'urine')
    const trend = buildLabTrendSeries(data, { ...identity, categoryId: 'urine', nameMode: 'standardized' })
    expect(trend.points[0]?.value).toBe(13)
    const pin = resolvePinnedLab(pivots, 'urine:' + name)
    expect(pin.latest?.value).toBe('13')
    expect(pin.latest?.cell.unit || '').toBe(unit)
    expect(pivots.urine.rows.find(r => r.values.size)?.testKey).toBe(name)
  }
})

it.each([undefined, '/[HPF]', '/uL', '10/HPF'])('keeps only compatible HPF reference bounds (%s)', unit => {
  const obs = {
    ...urine('RBC', 3, '/HPF', [loinc('13945-1')]),
    valueQuantity: { value: 3, system: 'http://unitsofmeasure.org', code: '/[HPF]', unit: '/HPF' },
    referenceRange: [{ low: { value: 0, code: unit }, high: { value: 5, code: unit } }],
  }
  const identity = getLabPivotTestIdentity(obs, 'urine')
  const series = buildLabTrendSeries([obs], { ...identity, categoryId: 'urine', nameMode: 'standardized' })
  expect(series.points[0]?.referenceRange).toEqual(unit && unit !== '/[HPF]' ? undefined : { low: 0, high: 5 })
})

it('keeps a misfiled CBC result separate from a urine count with the same name', () => {
  const data = [urine('WBC', 6200, '/uL', [loinc('6690-2')]), urine('WBC', 13, '/uL', [])]
  const pivot = buildLabPivots(data).urine
  const values = pivot.rows.filter(r => r.values.size).map(r => r.values.get('2026-04-04')?.value)
  expect(values.sort()).toEqual(['13', '6.2'])
})

it('does not reuse a code-only HPF bound for a volume count', () => {
  const obs = {
    ...urine('RBC', 13, '/uL', [loinc('5808-1')]),
    referenceRange: [{ high: { value: 5, code: '/[HPF]' } }],
  }
  const identity = getLabPivotTestIdentity(obs, 'urine')
  const series = buildLabTrendSeries([obs], { ...identity, categoryId: 'urine', nameMode: 'standardized' })
  expect(series.points[0]?.value).toBe(13)
  expect(series.points[0]?.referenceRange).toBeUndefined()
})

it('separates an incorrectly filed blood count even when neither result has units', () => {
  const data = [urine('WBC', 6, '', [loinc('6690-2')]), urine('WBC', 13, '', [])]
  const rows = buildLabPivots(data).urine.rows.filter(r => r.values.size)
  expect(rows.map(r => r.values.get('2026-04-04')?.value).sort()).toEqual(['13', '6'])
})

it('respects a code-only CBC reference bound when scaling blood counts', () => {
  const obs = {
    ...urine('WBC', 6200, '/uL', [loinc('6690-2')]), specimen: { display: 'Blood' },
    referenceRange: [{ high: { value: 10, code: 'K/uL' } }],
  }
  const identity = getLabPivotTestIdentity(obs, 'cbc')
  const series = buildLabTrendSeries([obs], { ...identity, categoryId: 'cbc', nameMode: 'standardized' })
  expect(series.points[0]?.value).toBe(6.2)
  expect(series.points[0]?.referenceRange?.high).toBe(10)
})

it('keeps the urine creatinine and glucose columns, grouped and pinnable, for rows without a LOINC', () => {
  const pivot = buildLabPivots([urine('Urine Creatinine', 80, 'mg/dL', []), urine('Urine Glucose', 5, 'mg/dL', [])]).urine
  expect(row(pivot, 'CREA')?.subgroupId).toBe('ratio')
  expect(row(pivot, 'GLUCOSE')?.subgroupId).toBe('chemical')
  expect(resolvePinnedLab({ urine: pivot }, 'urine:CREA')).toMatchObject({ latest: { value: '80' } })
})
