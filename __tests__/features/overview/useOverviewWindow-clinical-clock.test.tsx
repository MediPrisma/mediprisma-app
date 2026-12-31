import { renderHook } from '@testing-library/react'
import { useOverviewWindow } from '@/features/clinical-summary/overview/hooks/useOverviewWindow'
import {
  DEMO_DATA_AS_OF_MS,
  MEDCLOUD_DEMO_DATA_AS_OF_MS,
  MEDCLOUD_DEMO_PATIENT_ID,
} from '@/src/shared/constants/demo-data.constants'

const WALL_CLOCK = Date.parse('2026-12-31T12:00:00+08:00')

let mockDemo = false

jest.mock('@/src/shared/hooks/use-now.hook', () => ({
  useNow: () => WALL_CLOCK,
}))

jest.mock('@/src/application/hooks/ai-generation/ai-data-source', () => ({
  isDemoDataActive: () => mockDemo,
}))

describe('useOverviewWindow clinical clock', () => {
  beforeEach(() => {
    mockDemo = false
    jest.useFakeTimers()
    jest.setSystemTime(WALL_CLOCK)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('anchors a real patient on the shared day clock', () => {
    const { result } = renderHook(() => useOverviewWindow(null, 'real-patient-1'))
    expect(result.current.window).toEqual({
      months: 3,
      startDay: '2026-09-30',
      endDay: '2026-12-31',
    })
  })

  it('anchors the health-bank demo on its as-of date', () => {
    mockDemo = true
    const { result } = renderHook(() => useOverviewWindow(null, 'demo-patient-1'))
    expect(DEMO_DATA_AS_OF_MS).toBe(Date.parse('2026-12-02T23:59:59+08:00'))
    expect(result.current.window).toEqual({
      months: 3,
      startDay: '2026-09-02',
      endDay: '2026-12-02',
    })
  })

  it('anchors the MediCloud demo on its own as-of date', () => {
    mockDemo = true
    const { result } = renderHook(() => useOverviewWindow(null, MEDCLOUD_DEMO_PATIENT_ID))
    expect(MEDCLOUD_DEMO_DATA_AS_OF_MS).toBe(Date.parse('2026-10-26T23:59:59+08:00'))
    expect(result.current.window).toEqual({
      months: 3,
      startDay: '2026-07-26',
      endDay: '2026-10-26',
    })
  })
})
