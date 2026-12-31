import { scopeClinicalDataForAi } from '@/src/core/utils/ai-clinical-scope.utils'
import { makeTimeRangeTest } from '@/src/core/utils/date-filter.utils'
import { labReportsCategory } from '@/src/core/categories/lab-reports.category'
import {
  ALL_DATA_FILTERS,
  ALL_DATA_SELECTION,
  DEFAULT_DATA_FILTERS,
} from '@/src/shared/constants/data-selection.constants'
import { DEMO_DATA_AS_OF_MS } from '@/src/shared/constants/demo-data.constants'

/** Wall clock far enough after the demo as-of date that 6-month / 1-year
 *  windows drop records the demo as-of date still keeps. */
const REAL_NOW = Date.parse('2027-06-15T12:00:00+08:00')
const DEMO_AS_OF = DEMO_DATA_AS_OF_MS

const labObs = (id: string, date: string, text: string, value: number) => ({
  id,
  resourceType: 'Observation',
  status: 'final',
  code: { text, coding: [{ system: 'http://loinc.org', code: '1988-5', display: text }] },
  effectiveDateTime: `${date}T08:00:00Z`,
  valueQuantity: { value, unit: 'mg/dL' },
  category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }],
})

const labReport = (id: string, date: string, observationId: string) => ({
  id,
  resourceType: 'DiagnosticReport',
  status: 'final',
  category: [{ coding: [{ code: 'LAB' }] }],
  effectiveDateTime: `${date}T08:00:00Z`,
  result: [{ reference: `Observation/${observationId}` }],
})

function chart() {
  return {
    encounters: [
      { id: 'visit-wall', class: { code: 'AMB' }, period: { start: '2027-06-01' } },
      { id: 'visit-demo', class: { code: 'AMB' }, period: { start: '2026-11-15' } },
      { id: 'visit-old', class: { code: 'AMB' }, period: { start: '2026-01-01' } },
    ],
    medications: [
      {
        id: 'med-wall',
        status: 'active',
        authoredOn: '2027-06-01',
        medicationCodeableConcept: { text: 'Wall-clock drug' },
        dispenseRequest: { expectedSupplyDuration: { value: 90, unit: 'd' } },
      },
      {
        id: 'med-demo',
        status: 'active',
        authoredOn: '2026-11-15',
        medicationCodeableConcept: { text: 'Demo-window drug' },
        dispenseRequest: { expectedSupplyDuration: { value: 90, unit: 'd' } },
      },
    ],
    procedures: [
      { id: 'proc-wall', status: 'completed', performedDateTime: '2027-06-01', code: { text: 'Recent procedure' } },
      { id: 'proc-demo', status: 'completed', performedDateTime: '2026-11-15', code: { text: 'Demo procedure' } },
    ],
    conditions: [
      {
        id: 'problem-wall',
        category: [{ coding: [{ code: 'problem-list-item' }] }],
        clinicalStatus: { coding: [{ code: 'active' }] },
        recordedDate: '2027-06-01',
        code: { text: 'Recent problem' },
      },
      {
        id: 'problem-demo',
        category: [{ coding: [{ code: 'problem-list-item' }] }],
        clinicalStatus: { coding: [{ code: 'active' }] },
        recordedDate: '2026-11-15',
        code: { text: 'Demo problem' },
      },
    ],
    observations: [
      labObs('crp-wall', '2027-06-01', 'CRP', 1.1),
      labObs('crp-demo', '2026-11-15', 'CRP', 1.4),
      {
        id: 'pulse-wall',
        status: 'final',
        code: { text: 'Pulse' },
        category: [{ coding: [{ code: 'vital-signs' }] }],
        effectiveDateTime: '2027-06-01T08:00:00Z',
        valueQuantity: { value: 72, unit: '/min' },
      },
      {
        id: 'pulse-demo',
        status: 'final',
        code: { text: 'Pulse' },
        category: [{ coding: [{ code: 'vital-signs' }] }],
        effectiveDateTime: '2026-11-15T08:00:00Z',
        valueQuantity: { value: 80, unit: '/min' },
      },
      {
        id: 'social-wall',
        status: 'final',
        code: { text: 'Smoking status' },
        category: [{ coding: [{ code: 'social-history' }] }],
        effectiveDateTime: '2027-06-01T08:00:00Z',
        valueString: 'never',
      },
      {
        id: 'social-demo',
        status: 'final',
        code: { text: 'Smoking status' },
        category: [{ coding: [{ code: 'social-history' }] }],
        effectiveDateTime: '2026-11-15T08:00:00Z',
        valueString: 'former',
      },
    ],
    vitalSigns: [
      {
        id: 'pulse-wall',
        status: 'final',
        code: { text: 'Pulse' },
        category: [{ coding: [{ code: 'vital-signs' }] }],
        effectiveDateTime: '2027-06-01T08:00:00Z',
        valueQuantity: { value: 72, unit: '/min' },
      },
      {
        id: 'pulse-demo',
        status: 'final',
        code: { text: 'Pulse' },
        category: [{ coding: [{ code: 'vital-signs' }] }],
        effectiveDateTime: '2026-11-15T08:00:00Z',
        valueQuantity: { value: 80, unit: '/min' },
      },
    ],
    diagnosticReports: [
      labReport('lab-wall', '2027-06-01', 'crp-wall'),
      labReport('lab-demo', '2026-11-15', 'crp-demo'),
      {
        id: 'cxr-wall',
        status: 'final',
        category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0074', code: 'RAD' }] }],
        code: { text: 'Chest X-ray' },
        effectiveDateTime: '2027-06-01T08:00:00Z',
        conclusion: 'clear',
      },
      {
        id: 'cxr-demo',
        status: 'final',
        category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0074', code: 'RAD' }] }],
        code: { text: 'Chest X-ray follow-up' },
        effectiveDateTime: '2026-03-01T08:00:00Z',
        conclusion: 'stable',
      },
    ],
    imagingStudies: [
      { id: 'study-wall', started: '2027-06-01', description: 'Recent CT' },
      { id: 'study-demo', started: '2026-03-01', description: 'Demo CT' },
    ],
    immunizations: [
      { id: 'imm-wall', status: 'completed', occurrenceDateTime: '2027-06-01', vaccineCode: { text: 'Influenza' } },
      { id: 'imm-demo', status: 'completed', occurrenceDateTime: '2026-03-01', vaccineCode: { text: 'Pneumococcal' } },
    ],
  } as any
}

const WINDOW_FILTERS = {
  ...DEFAULT_DATA_FILTERS,
  encounterTimeRange: '6m' as const,
  medicationTimeRange: '6m' as const,
  medicationStatus: 'all' as const,
  labReportTimeRange: '6m' as const,
  imagingReportTimeRange: '1y' as const,
  procedureTimeRange: '6m' as const,
  problemListTimeRange: '6m' as const,
  problemListStatus: 'all' as const,
  vitalSignsTimeRange: '6m' as const,
  observationTimeRange: '6m' as const,
  immunizationTimeRange: '1y' as const,
}

const ids = (rows: Array<{ id?: string }> | undefined) => (rows ?? []).map((row) => row.id).sort()

describe('AI clinical scope time windows honour nowMs', () => {
  beforeAll(() => {
    jest.useFakeTimers()
    jest.setSystemTime(REAL_NOW)
  })

  afterAll(() => {
    jest.useRealTimers()
  })

  it('keeps real-patient windows on the real clock when nowMs equals now', () => {
    const input = chart()
    const withNowMs = scopeClinicalDataForAi(input, ALL_DATA_SELECTION, WINDOW_FILTERS, [], REAL_NOW)
    const defaultClock = scopeClinicalDataForAi(input, ALL_DATA_SELECTION, WINDOW_FILTERS, [])

    expect(ids(withNowMs.encounters)).toEqual(ids(defaultClock.encounters))
    expect(ids(withNowMs.medications)).toEqual(ids(defaultClock.medications))
    expect(ids(withNowMs.procedures)).toEqual(ids(defaultClock.procedures))
    expect(ids(withNowMs.conditions)).toEqual(ids(defaultClock.conditions))
    expect(ids(withNowMs.diagnosticReports)).toEqual(ids(defaultClock.diagnosticReports))
    expect(ids(withNowMs.imagingStudies)).toEqual(ids(defaultClock.imagingStudies))
    expect(ids(withNowMs.vitalSigns)).toEqual(ids(defaultClock.vitalSigns))
    expect(ids(withNowMs.observations)).toEqual(ids(defaultClock.observations))
    expect(ids(withNowMs.immunizations)).toEqual(ids(defaultClock.immunizations))

    expect(ids(withNowMs.encounters)).toEqual(['visit-wall'])
    expect(ids(withNowMs.medications)).toEqual(['med-wall'])
    expect(ids(withNowMs.procedures)).toEqual(['proc-wall'])
    expect(ids(withNowMs.conditions)).toEqual(['problem-wall'])
    expect(ids(withNowMs.vitalSigns)).toEqual(['pulse-wall'])
    expect(ids(withNowMs.immunizations)).toEqual(['imm-wall'])
    expect(ids(withNowMs.diagnosticReports)).toEqual(expect.arrayContaining(['lab-wall']))
    expect(ids(withNowMs.diagnosticReports)).not.toEqual(expect.arrayContaining(['lab-demo']))
    expect(ids(withNowMs.imagingStudies)).toEqual(['study-wall'])
  })

  it('judges demo windows against the as-of date even when the wall clock has moved on', () => {
    const scoped = scopeClinicalDataForAi(chart(), ALL_DATA_SELECTION, WINDOW_FILTERS, [], DEMO_AS_OF)

    expect(ids(scoped.encounters)).toEqual(['visit-demo'])
    expect(ids(scoped.medications)).toEqual(['med-demo'])
    expect(ids(scoped.procedures)).toEqual(['proc-demo'])
    expect(ids(scoped.conditions)).toEqual(['problem-demo'])
    expect(ids(scoped.vitalSigns)).toEqual(['pulse-demo'])
    expect(ids(scoped.immunizations)).toEqual(expect.arrayContaining(['imm-demo']))
    expect(ids(scoped.immunizations)).not.toEqual(expect.arrayContaining(['imm-wall']))
    expect(ids(scoped.diagnosticReports)).toEqual(expect.arrayContaining(['lab-demo']))
    expect(ids(scoped.diagnosticReports)).not.toEqual(expect.arrayContaining(['lab-wall']))
    expect(ids(scoped.imagingStudies)).toEqual(['study-demo'])
    expect(ids(scoped.observations)).toEqual(expect.arrayContaining(['crp-demo', 'pulse-demo', 'social-demo']))
    expect(ids(scoped.observations)).not.toEqual(expect.arrayContaining(['crp-wall', 'pulse-wall', 'social-wall']))
  })

  it('does not let a later wall clock age demo-as-of lab windows', () => {
    const inWindow = makeTimeRangeTest('6m', { encounters: [] }, DEMO_AS_OF)
    expect(inWindow('2026-11-15')).toBe(true)
    expect(inWindow('2027-06-01')).toBe(false)
    expect(makeTimeRangeTest('6m', { encounters: [] }, REAL_NOW)('2026-11-15')).toBe(false)
    expect(makeTimeRangeTest('6m', { encounters: [] })('2027-06-01')).toBe(true)
  })

  it('formats the AI lab section against the same nowMs the scope uses', () => {
    const input = chart()
    const data = labReportsCategory.extractData(input)
    const demoSection = labReportsCategory.getContextSection(
      data,
      { ...ALL_DATA_FILTERS, labReportTimeRange: '6m', labDepth: 'all' } as any,
      input,
      DEMO_AS_OF,
    )
    const realSection = labReportsCategory.getContextSection(
      data,
      { ...ALL_DATA_FILTERS, labReportTimeRange: '6m', labDepth: 'all' } as any,
      input,
      REAL_NOW,
    )
    const demoText = JSON.stringify(demoSection)
    const realText = JSON.stringify(realSection)
    expect(demoText).toContain('1.4')
    expect(demoText).not.toContain('1.1')
    expect(realText).toContain('1.1')
    expect(realText).not.toContain('1.4')
  })

  it('leaves data-selection lab counts on the wall clock', () => {
    const input = chart()
    const data = labReportsCategory.extractData(input)
    const count = labReportsCategory.getCount(
      data,
      { labReportTimeRange: '6m', labDepth: 'all' } as any,
      input,
    )
    // Wall clock is 2027-06-15, so only the 2027-06-01 reading is inside 6m.
    expect(count).toBe(1)
  })
})
