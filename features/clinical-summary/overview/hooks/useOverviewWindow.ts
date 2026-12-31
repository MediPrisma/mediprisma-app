"use client"

// Range state for the 總覽 tab.
//
// The range a clinician picks is a preference: it is remembered (the caller
// stores it in 門診偏好) and the next chart opens on it. What is NOT carried
// over is a range that only applies to one chart — the window widened because
// this patient had nothing inside the remembered one. That lives here, tied to
// the chart it was made for, so the next patient starts from the remembered
// range again.
import { useCallback, useMemo, useState } from 'react'
import { isDemoDataActive } from '@/src/application/hooks/ai-generation/ai-data-source'
import { taipeiDay } from '@/src/core/utils/calendar-day'
import { clinicalNowMs } from '@/src/shared/constants/demo-data.constants'
import { useNow } from '@/src/shared/hooks/use-now.hook'
import {
  DEFAULT_OVERVIEW_RANGE_MONTHS,
  buildOverviewWindow,
  buildOverviewWindowOnDay,
  type OverviewRangeMonths,
  type OverviewWindow,
} from '../utils/overview-selectors'

export interface UseOverviewWindowResult {
  months: OverviewRangeMonths
  /** The reader picked this range on this chart. */
  setMonths: (months: OverviewRangeMonths) => void
  /** Show a longer window on this chart only, without it being a choice. */
  widenTo: (months: OverviewRangeMonths) => void
  /** The reader picked a range on this chart, so it is not widened for them. */
  chosenForChart: boolean
  window: OverviewWindow
  /** Clinical clock used for this chart: demo as-of date, otherwise the day clock. */
  nowMs: number
}

interface ChartRange {
  chartKey: string | null
  months: OverviewRangeMonths
  chosen: boolean
}

/**
 * @param remembered the range last picked on any chart; `null` = never picked.
 * @param chartKey identifies the open chart (the patient id).
 */
export function useOverviewWindow(
  remembered: OverviewRangeMonths | null = null,
  chartKey: string | null = null,
): UseOverviewWindowResult {
  const [chartRange, setChartRange] = useState<ChartRange | null>(null)
  const forThisChart = chartRange && chartRange.chartKey === chartKey ? chartRange : null
  const months = forThisChart?.months ?? remembered ?? DEFAULT_OVERVIEW_RANGE_MONTHS
  // Re-anchor when the calendar day rolls over on a tab left open overnight.
  // Demo charts stay on their as-of date so the window matches the rest of
  // the demo; real patients keep the shared day clock.
  const wallNowMs = useNow()
  const demoActive = isDemoDataActive()
  const nowMs = demoActive ? clinicalNowMs(true, chartKey) : wallNowMs
  const window = useMemo(
    () => (demoActive
      ? buildOverviewWindowOnDay(months, taipeiDay(nowMs))
      : buildOverviewWindow(months, nowMs)),
    [demoActive, months, nowMs],
  )
  const setMonths = useCallback(
    (next: OverviewRangeMonths) => setChartRange({ chartKey, months: next, chosen: true }),
    [chartKey],
  )
  const widenTo = useCallback(
    (next: OverviewRangeMonths) => setChartRange({ chartKey, months: next, chosen: false }),
    [chartKey],
  )
  return { months, setMonths, widenTo, chosenForChart: !!forThisChart?.chosen, window, nowMs }
}
