import { renderHook } from '@testing-library/react'
import { useDataCategories } from '@/features/data-selection/hooks/useDataCategories'
import { ensureCategoriesInitialized } from '@/src/core/categories/init'
import type { ClinicalDataCollection } from '@/src/core/entities/clinical-data.entity'
import { DEFAULT_DATA_FILTERS } from '@/src/shared/constants/data-selection.constants'
import {
  DEMO_DATA_AS_OF_MS,
  MEDCLOUD_DEMO_PATIENT_ID,
} from '@/src/shared/constants/demo-data.constants'

const WALL_CLOCK = Date.parse('2026-12-31T12:00:00+08:00')

let mockDemo = false
let mockPatientId = 'real-patient-1'

jest.mock('@/src/application/providers/language.provider', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { zhTW: translations } = require('@/src/shared/i18n/locales/zh-TW')
  return { useLanguage: () => ({ t: translations, locale: 'zh-TW' }) }
})

jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({
  usePatient: () => ({ patient: { id: mockPatientId } }),
}))

jest.mock('@/src/application/hooks/ai-generation/ai-data-source', () => ({
  isDemoDataActive: () => mockDemo,
}))

const emptyCollection = {
  conditions: [],
  medications: [],
  medicationRemainingSummaries: [],
  allergies: [],
  observations: [],
  vitalSigns: [],
  diagnosticReports: [],
  imagingStudies: [],
  procedures: [],
  encounters: [],
  documentReferences: [],
  compositions: [],
  immunizations: [],
  consents: [],
  devices: [],
  carePlans: [],
} as unknown as ClinicalDataCollection

function collectionWithWindowedRecords(): ClinicalDataCollection {
  return {
    ...emptyCollection,
    encounters: [
      { id: 'june-visit', period: { start: '2026-06-10' } },
      { id: 'dec-visit', period: { start: '2026-12-01' } },
    ],
    immunizations: [{
      id: 'late-2025-flu',
      status: 'completed',
      occurrenceDateTime: '2025-12-15',
      vaccineCode: { text: 'Influenza vaccine' },
    }],
  } as unknown as ClinicalDataCollection
}

describe('useDataCategories clinical clock', () => {
  beforeAll(() => ensureCategoriesInitialized())

  beforeEach(() => {
    mockDemo = false
    mockPatientId = 'real-patient-1'
    jest.useFakeTimers()
    jest.setSystemTime(WALL_CLOCK)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('keeps a real patient on the wall clock', () => {
    const { result } = renderHook(() => useDataCategories(
      collectionWithWindowedRecords(),
      0,
      DEFAULT_DATA_FILTERS,
    ))
    const encounters = result.current.find((item) => item.id === 'encounters')
    expect(encounters?.count).toBe(1)
  })

  it('counts demo visits against the health-bank as-of date months later', () => {
    mockDemo = true
    mockPatientId = 'demo-patient-1'
    expect(DEMO_DATA_AS_OF_MS).toBeGreaterThan(Date.parse('2026-06-10'))

    const { result } = renderHook(() => useDataCategories(
      collectionWithWindowedRecords(),
      0,
      DEFAULT_DATA_FILTERS,
    ))
    const encounters = result.current.find((item) => item.id === 'encounters')
    expect(encounters?.count).toBe(2)
  })

  it('counts demo immunizations in a 1-year window against the as-of date', () => {
    mockDemo = true
    mockPatientId = 'demo-patient-1'
    const { result } = renderHook(() => useDataCategories(
      collectionWithWindowedRecords(),
      0,
      { ...DEFAULT_DATA_FILTERS, immunizationTimeRange: '1y' },
    ))
    const immunizations = result.current.find((item) => item.id === 'immunizations')
    expect(immunizations?.count).toBe(1)
  })

  it('does not treat a MediCloud demo id as the health-bank clock when demo is off', () => {
    mockDemo = false
    mockPatientId = MEDCLOUD_DEMO_PATIENT_ID
    const { result } = renderHook(() => useDataCategories(
      collectionWithWindowedRecords(),
      0,
      DEFAULT_DATA_FILTERS,
    ))
    const encounters = result.current.find((item) => item.id === 'encounters')
    expect(encounters?.count).toBe(1)
  })
})
