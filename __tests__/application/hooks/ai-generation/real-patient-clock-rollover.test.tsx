import { renderHook } from '@testing-library/react'
import { useClinicalAiInput } from '@/src/application/hooks/ai-generation/use-clinical-ai-input.hook'
import { ensureCategoriesInitialized } from '@/src/core/categories/init'
import { ALL_DATA_FILTERS, ALL_DATA_SELECTION } from '@/src/shared/constants/data-selection.constants'

const mockPatient = { id: 'real-patient-1', gender: 'male', birthDate: '1970-01-01' }
let mockNowMs = Date.parse('2026-12-30T15:00:00+08:00')
const mockProfile = {
  selection: { ...ALL_DATA_SELECTION },
  filters: { ...ALL_DATA_FILTERS, encounterTimeRange: '1w' as const },
  documentMode: 'all' as const,
  documentIds: [],
}
const mockData = {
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
  encounters: [
    { id: 'visit-dec-24', status: 'finished', class: { code: 'AMB' }, period: { start: '2026-12-24T08:00:00+08:00' } },
    { id: 'visit-dec-30', status: 'finished', class: { code: 'AMB' }, period: { start: '2026-12-30T09:00:00+08:00' } },
  ],
  documentReferences: [],
  compositions: [],
  immunizations: [],
  consents: [],
  devices: [],
  carePlans: [],
}

jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({ usePatient: () => ({ patient: mockPatient }) }))
jest.mock('@/src/application/hooks/clinical-data/use-clinical-data-query.hook', () => ({ useClinicalData: () => mockData }))
jest.mock('@/src/application/providers/data-selection.provider', () => ({ useDataSelection: () => ({ getProfile: () => mockProfile }) }))
jest.mock('@/src/application/providers/language.provider', () => ({ useLanguage: () => ({ locale: 'en' }) }))
jest.mock('@/src/application/providers/audience.provider', () => ({ useAudience: () => ({ audience: 'medical' }) }))
jest.mock('@/src/application/hooks/ai-generation/ai-data-source', () => ({
  ...jest.requireActual('@/src/application/hooks/ai-generation/ai-data-source'),
  isDemoDataActive: () => false,
}))
jest.mock('@/src/shared/hooks/use-now.hook', () => ({ useNow: () => mockNowMs }))

describe('real-patient AI windows follow the day clock', () => {
  beforeAll(() => {
    ensureCategoriesInitialized()
    jest.useFakeTimers()
  })

  afterAll(() => {
    jest.useRealTimers()
  })

  it('drops a one-week visit after the same patient object crosses midnight', () => {
    mockNowMs = Date.parse('2026-12-30T15:00:00+08:00')
    jest.setSystemTime(mockNowMs)
    const { result, rerender } = renderHook(() => useClinicalAiInput(128_000, 'insights', 0.62))
    expect(result.current.clinicalContext).toContain('showing 2 of 2')

    mockNowMs = Date.parse('2026-12-31T15:00:00+08:00')
    jest.setSystemTime(mockNowMs)
    rerender()
    expect(result.current.clinicalContext).toContain('showing 1 of 2')
    expect(result.current.clinicalData?.encounters?.map((encounter) => encounter.id)).toEqual(['visit-dec-30'])
  })
})
