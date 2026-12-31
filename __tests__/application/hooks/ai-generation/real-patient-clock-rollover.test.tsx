import { renderHook, act } from '@testing-library/react'
import { useClinicalAiInput } from '@/src/application/hooks/ai-generation/use-clinical-ai-input.hook'
import { useClinicalContext } from '@/src/application/hooks/use-clinical-context.hook'
import { ensureCategoriesInitialized } from '@/src/core/categories/init'
import { ALL_DATA_FILTERS, ALL_DATA_SELECTION } from '@/src/shared/constants/data-selection.constants'

const mockPatient = { id: 'real-patient-1', gender: 'male', birthDate: '1970-01-01' }
const mockProfile = {
  selection: { ...ALL_DATA_SELECTION },
  filters: { ...ALL_DATA_FILTERS, encounterTimeRange: '1w' as '1w' | '6m' },
  documentMode: 'all' as const,
  documentIds: [],
}

function chart(encounters: Array<{ id: string; start: string }>) {
  return {
    isLoading: false,
    isFetching: false,
    error: null,
    hasBlockingQueryIssues: false,
    conditions: [],
    medications: [],
    medicationRemainingSummaries: [],
    allergies: [],
    observations: [],
    vitalSigns: [],
    diagnosticReports: [],
    imagingStudies: [],
    procedures: [],
    encounters: encounters.map((encounter) => ({
      id: encounter.id,
      status: 'finished',
      class: { code: 'AMB' },
      period: { start: encounter.start },
    })),
    documentReferences: [],
    compositions: [],
    immunizations: [],
    consents: [],
    devices: [],
    carePlans: [],
  }
}

let mockData = chart([
  { id: 'visit-dec-24', start: '2026-12-24T08:00:00+08:00' },
  { id: 'visit-dec-30', start: '2026-12-30T09:00:00+08:00' },
])

jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({ usePatient: () => ({ patient: mockPatient }) }))
jest.mock('@/src/application/hooks/clinical-data/use-clinical-data-query.hook', () => ({ useClinicalData: () => mockData }))
jest.mock('@/src/application/providers/data-selection.provider', () => ({ useDataSelection: () => ({ getProfile: () => mockProfile }) }))
jest.mock('@/src/application/providers/language.provider', () => ({ useLanguage: () => ({ locale: 'en' }) }))
jest.mock('@/src/application/providers/audience.provider', () => ({ useAudience: () => ({ audience: 'medical' }) }))
jest.mock('@/src/application/hooks/ai-generation/ai-data-source', () => ({
  ...jest.requireActual('@/src/application/hooks/ai-generation/ai-data-source'),
  isDemoDataActive: () => false,
}))

describe('real-patient AI windows follow the wall clock', () => {
  beforeAll(() => {
    ensureCategoriesInitialized()
  })

  beforeEach(() => {
    jest.useFakeTimers()
    mockProfile.filters = { ...ALL_DATA_FILTERS, encounterTimeRange: '1w' }
    mockData = chart([
      { id: 'visit-dec-24', start: '2026-12-24T08:00:00+08:00' },
      { id: 'visit-dec-30', start: '2026-12-30T09:00:00+08:00' },
    ])
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('keeps a same-day visit that arrives after the morning day-clock snapshot', () => {
    jest.setSystemTime(Date.parse('2026-12-30T08:00:00+08:00'))
    mockData = chart([
      { id: 'visit-dec-30-morning', start: '2026-12-30T07:00:00+08:00' },
    ])
    const { result, rerender, unmount } = renderHook(() => useClinicalAiInput(128_000, 'insights', 0.62))
    expect(result.current.clinicalContext).toContain('showing 1 of 1')

    act(() => {
      jest.setSystemTime(Date.parse('2026-12-30T10:00:00+08:00'))
    })
    mockData = chart([
      { id: 'visit-dec-30-morning', start: '2026-12-30T07:00:00+08:00' },
      { id: 'visit-dec-30-late', start: '2026-12-30T09:00:00+08:00' },
    ])
    rerender()

    expect(result.current.clinicalContext).toContain('showing 2 of 2')
    expect(result.current.clinicalData?.encounters?.map((encounter) => encounter.id)).toEqual([
      'visit-dec-30-late',
      'visit-dec-30-morning',
    ])
    unmount()
  })

  it('drops a one-week visit after midnight when the same chart is refiltered in the afternoon', () => {
    jest.setSystemTime(Date.parse('2026-12-30T15:00:00+08:00'))
    const { result, rerender, unmount } = renderHook(() => useClinicalAiInput(128_000, 'insights', 0.62))
    expect(result.current.clinicalContext).toContain('showing 2 of 2')

    act(() => {
      jest.advanceTimersByTime(9 * 60 * 60 * 1000 + 2000)
    })
    act(() => {
      jest.setSystemTime(Date.parse('2026-12-31T15:00:00+08:00'))
    })
    mockProfile.filters = { ...ALL_DATA_FILTERS, encounterTimeRange: '6m' }
    rerender()
    mockProfile.filters = { ...ALL_DATA_FILTERS, encounterTimeRange: '1w' }
    rerender()

    expect(result.current.clinicalContext).toContain('showing 1 of 2')
    expect(result.current.clinicalData?.encounters?.map((encounter) => encounter.id)).toEqual(['visit-dec-30'])
    unmount()
  })

  it('keeps real-patient export windows on the same refreshed wall clock', () => {
    jest.setSystemTime(Date.parse('2026-12-30T08:00:00+08:00'))
    mockData = chart([
      { id: 'visit-dec-30-morning', start: '2026-12-30T07:00:00+08:00' },
    ])
    const preview = renderHook(() => useClinicalAiInput(128_000, 'insights', 0.62))
    const exported = renderHook(() => useClinicalContext('aiExport'))
    expect(preview.result.current.clinicalContext).toContain('showing 1 of 1')
    expect(exported.result.current.getFormattedClinicalContext()).toContain('showing 1 of 1')

    act(() => {
      jest.setSystemTime(Date.parse('2026-12-30T10:00:00+08:00'))
    })
    mockData = chart([
      { id: 'visit-dec-30-morning', start: '2026-12-30T07:00:00+08:00' },
      { id: 'visit-dec-30-late', start: '2026-12-30T09:00:00+08:00' },
    ])
    preview.rerender()
    exported.rerender()

    expect(preview.result.current.clinicalContext).toContain('showing 2 of 2')
    expect(exported.result.current.getFormattedClinicalContext()).toContain('showing 2 of 2')
    preview.unmount()
    exported.unmount()
  })
})
