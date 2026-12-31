import { immunizationsCategory } from '@/src/core/categories/immunizations.category'
import { DEMO_DATA_AS_OF_MS } from '@/src/shared/constants/demo-data.constants'

describe('immunizationsCategory', () => {
  it('keeps every administration event instead of collapsing equal vaccine names', () => {
    const data = [
      { id: 'dose-1', status: 'completed', occurrenceDateTime: '2024-01-01', vaccineCode: { text: 'Influenza vaccine' }, lotNumber: 'A' },
      { id: 'dose-2', status: 'completed', occurrenceDateTime: '2025-01-01', vaccineCode: { text: 'Influenza vaccine' }, lotNumber: 'B' },
    ] as any
    const section = immunizationsCategory.getContextSection(data, { immunizationTimeRange: 'all' }) as any

    expect(immunizationsCategory.getCount(data, { immunizationTimeRange: 'all' })).toBe(2)
    expect(section?.items).toHaveLength(2)
    expect(section?.items[0]).toContain('lot=B')
    expect(section?.items[1]).toContain('lot=A')
  })

  it('labels entered-in-error records as invalid rather than administered', () => {
    const section = immunizationsCategory.getContextSection([{
      id: 'error',
      status: 'entered-in-error',
      vaccineCode: { text: 'Incorrect vaccine record' },
    }] as any, { immunizationTimeRange: 'all' }) as any

    expect(section?.items[0]).toContain('INVALIDATED—do not treat as administered')
  })

  it('counts a bounded window against the supplied clinical clock, not the wall clock', () => {
    const wallClock = Date.parse('2027-12-31T12:00:00+08:00')
    jest.useFakeTimers()
    jest.setSystemTime(wallClock)
    try {
      const data = [
        { id: 'recent', status: 'completed', occurrenceDateTime: '2026-11-01', vaccineCode: { text: 'Influenza vaccine' } },
      ] as any
      const filters = { immunizationTimeRange: '1y' }

      expect(immunizationsCategory.getCount(data, filters, undefined, DEMO_DATA_AS_OF_MS)).toBe(1)
      expect(immunizationsCategory.getCount(data, filters)).toBe(0)
    } finally {
      jest.useRealTimers()
    }
  })
})
