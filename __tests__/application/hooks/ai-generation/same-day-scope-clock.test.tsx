// A chart opened in the morning must still include a prescription or record
// written later the same day. The day snapshot used for UI currentness is a
// separate clock; this suite only checks the clinical scope / context clocks.
import { renderHook } from '@testing-library/react'
import { useClinicalAiInput } from '@/src/application/hooks/ai-generation/use-clinical-ai-input.hook'
import { useClinicalContext } from '@/src/application/hooks/use-clinical-context.hook'
import { ensureCategoriesInitialized } from '@/src/core/categories/init'
import { DEFAULT_DATA_FILTERS, DEFAULT_DATA_SELECTION } from '@/src/shared/constants/data-selection.constants'

const MORNING = '2026-06-17T10:00:00+08:00'
const AFTERNOON = '2026-06-17T16:00:00+08:00'
const AFTERNOON_RECORD = '2026-06-17T15:00:00+08:00'

const mockPatient = { id: 'synthetic-same-day-patient', gender: 'female', birthDate: '1970-01-01' }

function defaultProfile() {
  return {
    selection: { ...DEFAULT_DATA_SELECTION, documents: false },
    filters: {
      ...DEFAULT_DATA_FILTERS,
      medicationStatus: 'active' as 'active' | 'all',
      medicationTimeRange: '6m' as const,
      labReportTimeRange: '3m' as const,
    },
    documentMode: 'all' as const,
    documentIds: [] as string[],
  }
}

let mockProfile = defaultProfile()

function emptyChart() {
  return {
    isLoading: false,
    isFetching: false,
    error: null,
    hasBlockingQueryIssues: false,
    conditions: [],
    medications: [] as unknown[],
    medicationRemainingSummaries: [],
    allergies: [],
    observations: [] as unknown[],
    vitalSigns: [],
    diagnosticReports: [] as unknown[],
    imagingStudies: [],
    procedures: [],
    encounters: [{ id: 'visit', status: 'finished', class: { code: 'AMB' }, period: { start: '2026-06-17' } }],
    documentReferences: [],
    compositions: [],
    immunizations: [],
    consents: [],
    devices: [],
    carePlans: [],
  }
}

let mockData = emptyChart()

jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({
  usePatient: () => ({ patient: mockPatient }),
}))
jest.mock('@/src/application/hooks/clinical-data/use-clinical-data-query.hook', () => ({
  useClinicalData: () => mockData,
}))
jest.mock('@/src/application/providers/data-selection.provider', () => ({
  useDataSelection: () => ({ getProfile: () => mockProfile }),
}))
jest.mock('@/src/application/providers/language.provider', () => ({
  useLanguage: () => ({ locale: 'en' }),
}))
jest.mock('@/src/application/providers/audience.provider', () => ({
  useAudience: () => ({ audience: 'medical' }),
}))
jest.mock('@/src/application/hooks/ai-generation/ai-data-source', () => ({
  ...jest.requireActual('@/src/application/hooks/ai-generation/ai-data-source'),
  isDemoDataActive: () => false,
}))

function afternoonPrescription() {
  return {
    id: 'afternoon-rx',
    status: 'unknown',
    authoredOn: AFTERNOON_RECORD,
    medicationCodeableConcept: { text: 'Synthetic afternoon medicine 5 mg' },
    dispenseRequest: { expectedSupplyDuration: { value: 4, unit: 'h' } },
  }
}

function afternoonLab() {
  return {
    id: 'afternoon-lab',
    status: 'final',
    effectiveDateTime: AFTERNOON_RECORD,
    category: [{ coding: [{ code: 'laboratory' }] }],
    code: { text: 'Synthetic afternoon sodium', coding: [{ code: '2951-2' }] },
    valueQuantity: { value: 140, unit: 'mmol/L' },
  }
}

describe('same-day clinical scope clock', () => {
  beforeAll(() => ensureCategoriesInitialized())

  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date(MORNING))
    mockData = emptyChart()
    mockProfile = defaultProfile()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('includes a prescription written after the morning snapshot in the AI scope', () => {
    const { result, rerender } = renderHook(() => useClinicalAiInput(128_000, 'insights', 0.62))
    expect(result.current.dataReady).toBe(true)
    expect(result.current.clinicalNowMs).toBe(Date.parse(MORNING))

    jest.setSystemTime(new Date(AFTERNOON))
    mockData = {
      ...emptyChart(),
      medications: [afternoonPrescription()],
    }
    rerender()

    expect(result.current.clinicalContext).toContain('Synthetic afternoon medicine 5 mg')
    expect(result.current.catalog.map((entry) => entry.resourceId)).toContain('afternoon-rx')
  })

  it('includes a prescription written after the morning snapshot in clinical context', () => {
    const { result, rerender } = renderHook(() => useClinicalContext('insights'))
    expect(result.current.getFullClinicalContext()).not.toContain('Synthetic afternoon medicine 5 mg')

    jest.setSystemTime(new Date(AFTERNOON))
    mockData = {
      ...emptyChart(),
      medications: [afternoonPrescription()],
    }
    rerender()

    expect(result.current.getFullClinicalContext()).toContain('Synthetic afternoon medicine 5 mg')
  })

  it('includes a lab written after the morning snapshot in clinical context', () => {
    const { result, rerender } = renderHook(() => useClinicalContext('insights'))
    expect(result.current.getFullClinicalContext()).not.toContain('Synthetic afternoon sodium')

    jest.setSystemTime(new Date(AFTERNOON))
    mockData = {
      ...emptyChart(),
      observations: [afternoonLab()],
      diagnosticReports: [{
        id: 'afternoon-lab-report',
        status: 'final',
        effectiveDateTime: AFTERNOON_RECORD,
        category: [{ coding: [{ code: 'LAB' }] }],
        code: { text: 'Synthetic afternoon sodium panel' },
        result: [{ reference: 'Observation/afternoon-lab' }],
      }],
    }
    rerender()

    const text = result.current.getFullClinicalContext()
    expect(text).toMatch(/Na \(mmol\/L\)|Synthetic afternoon sodium/)
    expect(text).toContain('140')
  })

  it('refreshes the AI clock when only medication filters change after supply ends', () => {
    const chart = {
      ...emptyChart(),
      medications: [{
        id: 'morning-rx',
        status: 'unknown',
        authoredOn: '2026-06-17T09:00:00+08:00',
        medicationCodeableConcept: { text: 'Synthetic morning medicine 5 mg' },
        dispenseRequest: { expectedSupplyDuration: { value: 4, unit: 'h' } },
      }],
    }
    mockData = chart
    mockProfile = {
      ...defaultProfile(),
      filters: { ...defaultProfile().filters, medicationStatus: 'all' },
    }

    const { result, rerender } = renderHook(() => useClinicalAiInput(128_000, 'insights', 0.62))
    expect(result.current.dataReady).toBe(true)
    expect(result.current.clinicalContext).toContain('Synthetic morning medicine 5 mg')
    expect(result.current.clinicalNowMs).toBe(Date.parse(MORNING))

    jest.setSystemTime(new Date(AFTERNOON))
    mockProfile = {
      ...mockProfile,
      filters: { ...mockProfile.filters, medicationStatus: 'active' },
    }
    rerender()

    expect(mockData).toBe(chart)
    expect(result.current.clinicalNowMs).toBe(Date.parse(AFTERNOON))
    expect(result.current.clinicalContext).not.toMatch(/Currently in use/)
    expect(result.current.clinicalContext).toContain('NOT currently in use')
    expect(result.current.clinicalContext).toContain('Synthetic morning medicine 5 mg')
  })
})
