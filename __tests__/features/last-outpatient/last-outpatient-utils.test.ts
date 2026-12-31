import {
  buildPriorLabValues,
  buildResultDays,
  hasHospitalOutpatientVisit,
  isHospitalOutpatientEncounter,
  isHospitalSourcedEncounter,
  clinicianCode,
  isOwnVisit,
  lastOwnVisitBefore,
  mergeVisitDetails,
  orderingVisitIds,
  displayClinicianName,
  resultsOrderedAt,
  preferHospitalEgfr,
} from '@/features/clinical-summary/last-outpatient/utils/last-outpatient'

const HOSPITAL_META = {
  source: 'https://web9.vghtpe.gov.tw/emr/qemr/',
  tag: [{ system: 'urn:wildcatch:source', code: 'vghtpe-outpatient-supplement' }],
}
const CLOUD_META = { source: 'https://medcloud2.nhi.gov.tw/imme0008/IMME0008S01' }

const encounter = (id: string, meta: any, overrides: Record<string, unknown> = {}) => ({
  resourceType: 'Encounter',
  id,
  meta,
  status: 'finished',
  class: { code: 'AMB' },
  period: { start: '2026-10-09T09:10:00+08:00' },
  ...overrides,
})

const creatinine = (id: string, value: number, date: string, extra: Record<string, unknown> = {}): any => ({
  resourceType: 'Observation',
  id,
  status: 'final',
  code: { coding: [{ system: 'http://loinc.org', code: '2160-0', display: 'Creatinine' }], text: 'Creatinine' },
  valueQuantity: { value, unit: 'mg/dL' },
  effectiveDateTime: date,
  ...extra,
})

describe('hospital outpatient visibility', () => {
  it('shows the tab only for a chart with a hospital outpatient visit', () => {
    const cloudOnly = [encounter('cloud-1', CLOUD_META), encounter('cloud-2', CLOUD_META)]
    expect(hasHospitalOutpatientVisit(cloudOnly)).toBe(false)
    expect(hasHospitalOutpatientVisit([])).toBe(false)
    expect(hasHospitalOutpatientVisit(undefined)).toBe(false)

    expect(hasHospitalOutpatientVisit([...cloudOnly, encounter('hospital-1', HOSPITAL_META)])).toBe(true)
  })

  it('does not count a hospital admission, emergency visit or a voided outpatient record', () => {
    expect(hasHospitalOutpatientVisit([
      encounter('imp', HOSPITAL_META, { class: { code: 'IMP' } }),
      encounter('emer', HOSPITAL_META, { class: { code: 'EMER' } }),
      encounter('cancelled', HOSPITAL_META, { status: 'cancelled' }),
      encounter('undated', HOSPITAL_META, { period: undefined }),
    ])).toBe(false)
  })

  it('counts a hospital visit that import merged into its cloud record', () => {
    const merged = encounter('cloud-merged', {
      ...CLOUD_META,
      tag: [{ system: 'urn:wildcatch:reconciliation', code: 'cloud-vghtpe-outpatient' }],
    }, { _sourceEncounterRecords: [encounter('hospital-copy', HOSPITAL_META), encounter('cloud-copy', CLOUD_META)] })
    expect(isHospitalSourcedEncounter(merged)).toBe(true)
    expect(isHospitalOutpatientEncounter(merged)).toBe(true)

    const tagOnly = encounter('cloud-tagged', {
      ...CLOUD_META,
      tag: [{ system: 'urn:wildcatch:reconciliation', code: 'cloud-vghtpe-outpatient' }],
    })
    expect(isHospitalSourcedEncounter(tagOnly)).toBe(true)
    expect(isHospitalSourcedEncounter(encounter('plain-cloud', CLOUD_META))).toBe(false)
  })
})

describe('the viewing doctor, by staff code', () => {
  it('reads the staff code HIS appends to a visit physician', () => {
    expect(clinicianCode('王志明 (DOC1234A)')).toBe('DOC1234A')
    expect(clinicianCode('王志明（doc1234a）')).toBe('DOC1234A')
    expect(clinicianCode('王志明')).toBeUndefined()
    expect(clinicianCode(undefined)).toBeUndefined()
    expect(displayClinicianName('王志明 (DOC1234A)')).toBe('王志明')
  })

  it('is the own visit only when the codes match, never by name', () => {
    expect(isOwnVisit({ physicianId: 'DOC1234A' }, 'DOC1234A')).toBe(true)
    expect(isOwnVisit({ physicianId: 'DOC9999Z' }, 'DOC1234A')).toBe(false)
    expect(isOwnVisit({}, 'DOC1234A')).toBe(false)
    expect(isOwnVisit({ physicianId: 'DOC1234A' }, null)).toBe(false)
  })
})

describe('result attribution', () => {
  const linked = creatinine('linked', 1.1, '2026-10-09', { encounter: { reference: 'Encounter/hospital-1' } })
  const inferred = creatinine('inferred', 1.2, '2026-10-09', {
    encounter: { reference: 'Encounter/hospital-1' },
    _encounterInferred: true,
  })
  const unlinked = creatinine('unlinked', 1.3, '2026-10-09')
  // A combined draw: one request served two same-day visits' orders.
  const shared = creatinine('shared', 1.4, '2026-10-09', { _orderEncounterIds: ['hospital-1', 'hospital-2'] })

  it('counts the source link and the orders, never a date-inferred link', () => {
    expect(orderingVisitIds(linked)).toEqual(['hospital-1'])
    expect(orderingVisitIds(inferred)).toEqual([])
    expect(orderingVisitIds(unlinked)).toEqual([])
    expect(orderingVisitIds(shared)).toEqual(['hospital-1', 'hospital-2'])
  })

  it('places a shared result under every visit that ordered it, and marks it shared', () => {
    const first = resultsOrderedAt([linked, inferred, unlinked, shared], new Set(['hospital-1']), 'hospital-1')
    expect(first.results.map((item) => item.id)).toEqual(['linked', 'shared'])
    expect([...first.shared]).toEqual(['shared'])
    expect(first.results.every((item) => item.encounter?.reference === 'Encounter/hospital-1')).toBe(true)

    const second = resultsOrderedAt([linked, inferred, unlinked, shared], new Set(['hospital-2']), 'hospital-2')
    expect(second.results.map((item) => item.id)).toEqual(['shared'])
    expect(second.results[0].encounter?.reference).toBe('Encounter/hospital-2')
  })

  it('treats the source records a visit was projected from as the same visit', () => {
    const projected = resultsOrderedAt([shared], new Set(['visit', 'hospital-1', 'hospital-2']), 'visit')
    expect(projected.results.map((item) => item.id)).toEqual(['shared'])
    expect(projected.shared.size).toBe(0)
  })
})

describe('previous lab values', () => {
  it.each([
    ['Creatinine', '2160-0', '2161-8', 'mg/dL', 'mg/dL'],
    ['RBC', '789-8', '13945-1', '10*6/uL', '/HPF'],
    ['Albumin', '1751-7', '14957-5', 'g/dL', 'mg/L'],
    ['Glucose', '2345-7', '5792-7', 'mg/dL', 'mg/dL'],
  ])('never takes %s from the other specimen, even without a prior match', (name, blood, urine, bloodUnit, urineUnit) => {
    const result = (id: string, code: string, day: string, value: number) => ({
      id, effectiveDateTime: day,
      code: { text: name, coding: [{ system: 'http://loinc.org', code }] },
      valueQuantity: { value, unit: code === urine ? urineUnit : bloodUnit },
      specimen: { display: code === urine ? 'Urine' : 'Blood' },
    })
    const prior = buildPriorLabValues([
      result('blood', blood, '2026-04-01', 1),
      result('urine', urine, '2026-05-01', 30),
      result('blood2', blood, '2026-06-01', 2),
      result('urine2', urine, '2026-07-01', 45),
    ], [])
    expect(prior.has('urine')).toBe(false)
    expect(prior.get('blood2')).toEqual({ value: '1', date: '2026-04-01' })
    expect(prior.get('urine2')).toEqual({ value: '30', date: '2026-05-01' })
  })

  it('does not let a glucose column fallback combine blood ketones with glucose', () => {
    const rows = ['ketone', 'glucose', 'ketone', 'glucose'].map((name, i) => ({
      id: String(i),
      effectiveDateTime: '2026-05-0' + (i + 1),
      code: {
        text: name === 'ketone' ? 'Ketone body' : 'Glucose',
        coding: [{ system: 'http://loinc.org', code: name === 'ketone' ? '53061-8' : '2345-7' }],
      },
      valueQuantity: { value: [0.6, 107, 0.4, 110][i], unit: name === 'ketone' ? 'mmol/L' : 'mg/dL' },
    }))
    const prior = buildPriorLabValues(rows, [])
    expect(prior.has('1')).toBe(false)
    expect(prior.get('2')).toEqual({ value: '0.6', date: '2026-05-01' })
    expect(prior.get('3')).toEqual({ value: '107', date: '2026-05-02' })
    const merged = mergeVisitDetails(rows.map(row => ({
      tests: [row], testGroups: [{ categoryId: 'glucose', tests: [row] }], reports: [],
    })), new Map(rows.map(row => [row.id, row])))
    expect(merged.tests.map(row => row.id)).toEqual(['2', '3'])
  })

  const a1c = (id: string, code: string, unit = '%', value = 6.2) => ({
    id, effectiveDateTime: '2026-03-0' + id,
    code: { text: 'HbA1c', coding: code ? [{ system: 'http://loinc.org', code }] : [] },
    valueQuantity: { value, unit },
  })

  it('allows verified percent methods, without crossing scales, calculations or mass concentrations', () => {
    const prior = buildPriorLabValues([
      a1c('1', '4548-4'), a1c('2', '17856-6', '％'), a1c('3', '4549-2'),
      a1c('4', '59261-8', 'mmol/mol', 52), a1c('5', '41995-2', 'g/dL'),
      a1c('6', '4548-4', 'mmol/mol', 53), a1c('7', '17855-8'), a1c('8', '4548-4'),
    ], [])
    expect([...prior.keys()].sort()).toEqual(['2', '3', '8'])
    expect(prior.get('8')?.date).toBe('2026-03-03')
  })

  it('keeps conflicting and unitless HbA1c observations visible without assigning them a prior value', () => {
    const conflict = a1c('2', '4548-4')
    conflict.code.coding.push({ system: 'http://loinc.org', code: '59261-8' })
    const rows = [a1c('1', '4548-4'), conflict, a1c('3', '4548-4', ''), a1c('4', '4548-4')]
    const prior = buildPriorLabValues(rows, [])
    expect([...prior.keys()]).toEqual(['4'])
    expect(prior.get('4')?.date).toBe('2026-03-01')
    const merged = mergeVisitDetails(rows.map(row => ({
      tests: [row], testGroups: [{ categoryId: 'glucose', tests: [row] }], reports: [],
    })), new Map(rows.map(row => [row.id, row])))
    expect(merged.tests.map(row => row.id)).toEqual(['2', '3', '4'])
  })

  it('uses a missing code only for an unambiguous match and never bridges conflicting codes', () => {
    const start = a1c('1', '4548-4')
    const missing = a1c('2', '')
    const end = a1c('3', '17855-8')
    expect(buildPriorLabValues([start, missing], []).get('2')?.date).toBe('2026-03-01')
    expect(buildPriorLabValues([missing, end], []).get('3')?.date).toBe('2026-03-02')
    expect(buildPriorLabValues([end, missing, start], []).size).toBe(0)
    const ambiguous = a1c('4', '17855-8')
    ambiguous.code.coding.push(...start.code.coding)
    const duplicate = a1c('5', '4548-4')
    duplicate.code.coding.push(...start.code.coding, { system: 'urn:hospital', code: 'local' })
    const prior = buildPriorLabValues([start, ambiguous, duplicate], [])
    expect(prior.has('4')).toBe(false)
    expect(prior.get('5')?.date).toBe('2026-03-01')
  })

  it('uses the latest result from an earlier day, never a same-day copy', () => {
    const prior = buildPriorLabValues([
      creatinine('old', 0.94, '2026-04-02T08:00:00+08:00'),
      creatinine('mid', 1.12, '2026-07-10T08:00:00+08:00'),
      creatinine('now-hospital', 1.26, '2026-10-09T09:40:00+08:00'),
      creatinine('now-cloud', 1.26, '2026-10-09T09:40:00+08:00'),
    ], [])

    expect(prior.get('now-hospital')).toEqual({ value: '1.12', date: '2026-07-10' })
    expect(prior.get('now-cloud')).toEqual({ value: '1.12', date: '2026-07-10' })
    expect(prior.get('mid')).toEqual({ value: '0.94', date: '2026-04-02' })
    expect(prior.has('old')).toBe(false)
  })

  it('takes the earlier day’s latest draw, whatever the input order', () => {
    const results = [
      creatinine('afternoon', 1.4, '2026-10-08T16:00:00+08:00'),
      creatinine('morning', 1.1, '2026-10-08T08:00:00+08:00'),
      creatinine('now', 1.3, '2026-10-09T09:40:00+08:00'),
    ]
    expect(buildPriorLabValues(results, []).get('now')).toEqual({ value: '1.4', date: '2026-10-08' })
    expect(buildPriorLabValues([...results].reverse(), []).get('now')).toEqual({ value: '1.4', date: '2026-10-08' })
  })

  it('keeps the earlier unit when it differs, rather than set two scales side by side', () => {
    const hb = (id: string, value: number, unit: string, date: string) => ({
      ...creatinine(id, value, date),
      code: { coding: [{ system: 'http://loinc.org', code: '718-7' }], text: 'Hemoglobin' },
      valueQuantity: { value, unit },
    })
    const prior = buildPriorLabValues([
      hb('then', 120, 'g/L', '2026-07-10T08:00:00+08:00'),
      hb('now', 12, 'g/dL', '2026-10-09T09:40:00+08:00'),
      hb('later', 12.4, 'g/dL', '2026-10-20T09:40:00+08:00'),
    ], [])
    expect(prior.get('now')).toEqual({ value: '120', date: '2026-07-10', unit: 'g/L' })
    expect(prior.get('later')).toEqual({ value: '12', date: '2026-10-09' })
  })

  it('reads results held inside a lab report too', () => {
    const prior = buildPriorLabValues([], [
      { resourceType: 'DiagnosticReport', id: 'dr-old', _observations: [creatinine('a', 1.0, '2026-07-10')] },
      { resourceType: 'DiagnosticReport', id: 'dr-new', _observations: [creatinine('b', 1.3, '2026-10-09')] },
    ])
    expect(prior.get('b')).toEqual({ value: '1', date: '2026-07-10' })
  })
})

describe('lastOwnVisitBefore', () => {
  const visits = [
    { date: '2026-11-07T09:00:00+08:00', physician: '陳怡君', physicianId: 'DOC1234A' },
    { date: '2026-10-20T09:00:00+08:00', physician: '陳怡君', physicianId: 'DOC9999Z' },
    { date: '2026-10-09T09:00:00+08:00', physician: '陳怡君', physicianId: 'DOC1234A' },
  ]
  it('is the doctor’s newest visit before today, a namesake with another code left out', () => {
    expect(lastOwnVisitBefore(visits, 'DOC1234A', '2026-11-07')).toBe(visits[2])
    expect(lastOwnVisitBefore(visits, 'DOC1234A', '2026-11-08')).toBe(visits[0])
  })
  it('is nothing without a code or an own visit', () => {
    expect(lastOwnVisitBefore(visits, null, '2026-11-07')).toBeUndefined()
    expect(lastOwnVisitBefore(visits, 'DOC0000X', '2026-11-07')).toBeUndefined()
  })
})

describe('mergeVisitDetails', () => {
  const test = (id: string, effectiveDateTime: string) => ({ id, effectiveDateTime })
  const source = new Map<string, any>([
    ['cr-new', creatinine('cr-new', 1.41, '2026-10-20')],
    ['cr-old', creatinine('cr-old', 1.26, '2026-10-09')],
  ])
  const report = (id: string, ids?: string[]) => ({ id, row: { diagnosticReportIds: ids } })

  it('keeps an analyte’s latest result, a combined draw once, and every result with no identity', () => {
    const newer = {
      tests: [test('cr-new', '2026-10-20T09:00:00+08:00'), test('shared', '2026-10-20T09:00:00+08:00'), test('free-1', '2026-10-20')],
      testGroups: [{ categoryId: 'chem', tests: [test('cr-new', '2026-10-20T09:00:00+08:00'), test('shared', '2026-10-20T09:00:00+08:00')] }, { categoryId: null, tests: [test('free-1', '2026-10-20')] }],
      reports: [report('r1', ['dr-1'])],
    }
    const older = {
      tests: [test('cr-old', '2026-10-09T09:00:00+08:00'), test('shared', '2026-10-20T09:00:00+08:00'), test('free-2', '2026-10-09')],
      testGroups: [{ categoryId: null, tests: [test('free-2', '2026-10-09')] }, { categoryId: 'chem', tests: [test('cr-old', '2026-10-09T09:00:00+08:00'), test('shared', '2026-10-20T09:00:00+08:00')] }],
      reports: [report('r1-copy', ['dr-1']), report('r2')],
    }
    const merged = mergeVisitDetails([newer, older], source)
    expect(merged.testGroups.map((group) => [group.categoryId, group.tests.map((item) => item.id)])).toEqual([
      ['chem', ['cr-new', 'shared']],
      [null, ['free-1', 'free-2']],
    ])
    expect(merged.tests.map((item) => item.id)).toEqual(['cr-new', 'shared', 'free-1', 'free-2'])
    expect(merged.reports.map((item) => item.id)).toEqual(['r1', 'r2'])
  })
})

// LDR-20261231-78186855, synthetic values: the hospital prints 「eGFR(EPI)」 and
// 雲端病歷 adds its own CKD-EPI calculation, which today's draw does not have yet.
describe('CKD-EPI eGFR from the hospital and from 雲端病歷', () => {
  const egfr = (id: string, value: number, date: string, calculated: boolean) => ({
    ...creatinine(id, value, date),
    ...(calculated ? { method: { text: '健保署計算' } } : {}),
    code: calculated
      ? { coding: [{ system: 'http://loinc.org', code: '62238-1' }], text: '腎絲球過濾率(新) ;(eGFR-CKD-EPI)' }
      : { coding: [{ system: 'http://loinc.org', code: '98979-8' }], text: 'eGFR(EPI)' },
    valueQuantity: { value, unit: calculated ? 'ml/min/1.73m²' : 'mL/min/{1.73_m2}' },
  })
  const today = egfr('hospital-new', 50, '2026-12-20T09:00:00+08:00', false)
  const before = egfr('hospital-old', 32, '2026-10-01T08:48:00+08:00', false)
  const beforeCalculated = egfr('calculated-old', 31, '2026-10-01T09:30:00+08:00', true)
  const oldestCalculated = egfr('calculated-oldest', 42, '2026-07-02', true)
  const all = [today, before, beforeCalculated, oldestCalculated]
  const visit = (...observations: any[]) => {
    const tests = observations.map(({ id, effectiveDateTime }) => ({ id, effectiveDateTime }))
    return { tests, testGroups: [{ categoryId: 'chem', tests }], reports: [] }
  }
  const shown = preferHospitalEgfr(all, []).observations
  const ids = (observations: any[]) => observations.map(({ id }) => id)

  it('drops the calculation on a day the hospital reported its own, and keeps it on any other day', () => {
    expect(ids(shown)).toEqual(['hospital-new', 'hospital-old', 'calculated-oldest'])
  })

  it('drops it from a panel too, wherever the hospital’s result sits', () => {
    const panel = { id: 'panel', _observations: [beforeCalculated, creatinine('crea', 1.5, '2026-10-01')] }
    const other = { id: 'other', _observations: [oldestCalculated] }
    const result = preferHospitalEgfr([before, beforeCalculated], [panel, other])
    expect(ids(result.observations)).toEqual(['hospital-old'])
    expect(ids(result.reports[0]._observations)).toEqual(['crea'])
    expect(result.reports[1]).toBe(other)
  })

  it('keeps it beside the hospital’s MDRD eGFR(M)', () => {
    const mdrd = { ...before, code: { coding: [{ system: 'http://loinc.org', code: '77147-7' }], text: 'eGFR(M)' } }
    expect(ids(preferHospitalEgfr([mdrd, beforeCalculated], []).observations)).toEqual(['hospital-old', 'calculated-old'])
  })

  it.each([
    ['no value', { valueQuantity: undefined }],
    ['text only', { valueQuantity: undefined, valueString: '檢體不足' }],
    ['cancelled', { status: 'cancelled' }],
  ])('keeps it alone when the hospital’s result has no usable number: %s, in either order', (_, patch) => {
    const empty = { ...before, ...patch }
    for (const pair of [[empty, beforeCalculated], [beforeCalculated, empty]]) {
      expect(ids(preferHospitalEgfr(pair, []).observations)).toEqual(['calculated-old'])
    }
  })

  it('is one row, the newest result; the calculation never stands as a second, older one', () => {
    const merged = mergeVisitDetails(
      shown.map((observation) => visit(observation)),
      new Map(shown.map((observation) => [observation.id, observation])),
    )
    expect(ids(merged.tests)).toEqual(['hospital-new'])
  })

  it('compares with the last day’s hospital result, or its calculation when that is all there is', () => {
    const prior = buildPriorLabValues(shown, [])
    expect(prior.get('hospital-new')).toEqual({ value: '32', date: '2026-10-01' })
    expect(prior.get('hospital-old')).toEqual({ value: '42', date: '2026-07-02' })
  })

  it('keeps the MDRD eGFR(M) apart', () => {
    const mdrd = { ...egfr('mdrd', 49, '2026-12-20T09:00:00+08:00', false), code: { coding: [{ system: 'http://loinc.org', code: '77147-7' }], text: 'eGFR(M)' } }
    expect(buildPriorLabValues([mdrd, before, beforeCalculated], []).has('mdrd')).toBe(false)
  })
})

describe('buildResultDays', () => {
  const day = (resource: any) => buildResultDays([{ id: 'x', ...resource }], []).get('x')

  it('never takes the NHI cloud’s upload day, even for a result with no other day', () => {
    const cloud = { meta: CLOUD_META, issued: '2026-10-28T00:00:00+08:00' }
    expect(day(cloud)).toBeUndefined()
    expect(day({ ...cloud, effectiveDateTime: '2026-10-12' })).toBe('2026-10-12')
    const days = buildResultDays([], [{ id: 'r', ...cloud, _observations: [{ id: 'm', valueString: 'x' }] }])
    expect([...days]).toEqual([])
    expect(day({ meta: HOSPITAL_META, effectiveDateTime: '2026-10-12', issued: '2026-10-18T10:00:00+08:00' })).toBe('2026-10-18')
  })

  it('gives a panel’s member without a day of its own its report’s', () => {
    const member = { id: 'm', valueString: 'x' }
    expect(buildResultDays([], [{ id: 'r', effectiveDateTime: '2026-11-02', _observations: [member] }]).get('m')).toBe('2026-11-02')
    expect(buildResultDays([], [{ id: 'r', effectivePeriod: { start: '2026-11-02T09:00:00+08:00' }, _observations: [member] }]).get('m')).toBe('2026-11-02')
    // The member's own day wins.
    expect(buildResultDays([], [{ id: 'r', effectiveDateTime: '2026-11-02', _observations: [{ ...member, effectiveDateTime: '2026-10-01' }] }]).get('m')).toBe('2026-10-01')
  })

  it('reads the Taiwan day whichever zone the time is written in', () => {
    expect(day({ effectiveDateTime: '2026-10-14T23:00:00Z' })).toBe('2026-10-15')
    expect(day({ effectiveDateTime: '2026-10-15T07:00:00+08:00' })).toBe('2026-10-15')
    expect(day({ effectiveDateTime: '2026-10-15' })).toBe('2026-10-15')
    expect(day({ effectiveDateTime: '2026-10-15T07:00:00' })).toBe('2026-10-15')
    expect(day({ meta: HOSPITAL_META, issued: '2026-10-14T23:00:00Z' })).toBe('2026-10-15')
  })
})
