import { encountersCategory } from '@/src/core/categories/encounters.category'
import { medicationsCategory } from '@/src/core/categories/medications.category'
import { DEMO_DATA_AS_OF_MS } from '@/src/shared/constants/demo-data.constants'
import { DEFAULT_DATA_FILTERS } from '@/src/shared/constants/data-selection.constants'

const WALL_CLOCK = Date.parse('2026-12-31T12:00:00+08:00')

describe('data-selection counts — clinical clock', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(WALL_CLOCK)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('counts visits in the default 6-month window against the demo as-of date', () => {
    const encounters = [
      { id: 'in-demo-window', period: { start: '2026-06-10' } },
      { id: 'after-demo', period: { start: '2026-12-01' } },
    ]

    expect(encountersCategory.getCount(
      encounters,
      { encounterTimeRange: DEFAULT_DATA_FILTERS.encounterTimeRange },
      undefined,
      DEMO_DATA_AS_OF_MS,
    )).toBe(2)

    // On 2026-12-31 the June visit has aged out of the 180-day window.
    expect(encountersCategory.getCount(
      encounters,
      { encounterTimeRange: DEFAULT_DATA_FILTERS.encounterTimeRange },
    )).toBe(1)
  })

  it('counts medications in the default 6-month window against the demo as-of date', () => {
    const medications = [
      { id: 'june-rx', status: 'completed', authoredOn: '2026-06-10', medicationCodeableConcept: { text: 'Synthetic A' } },
      { id: 'dec-rx', status: 'completed', authoredOn: '2026-12-01', medicationCodeableConcept: { text: 'Synthetic B' } },
    ] as any

    expect(medicationsCategory.getCount(
      medications,
      { medicationStatus: 'all', medicationTimeRange: DEFAULT_DATA_FILTERS.medicationTimeRange },
      undefined,
      DEMO_DATA_AS_OF_MS,
    )).toBe(2)

    expect(medicationsCategory.getCount(
      medications,
      { medicationStatus: 'all', medicationTimeRange: DEFAULT_DATA_FILTERS.medicationTimeRange },
    )).toBe(1)
  })
})
