import { fireEvent, render, screen, within } from '@testing-library/react'
import { VisitTimeline } from '@/features/clinical-summary/overview/components/VisitTimeline'
import type { OverviewVisitItem } from '@/features/clinical-summary/overview/hooks/useOverviewData'
import {
  windowOffsetPercent,
  type OverviewWindow,
} from '@/features/clinical-summary/overview/utils/overview-selectors'
import type { VisitRecord } from '@/features/clinical-summary/visit-history/hooks/useVisitHistory'

jest.mock('@/src/application/providers/language.provider', () => ({
  useLanguage: () => ({ locale: 'zh-TW', t: jest.requireActual('@/src/shared/i18n/locales/zh-TW').zhTW }),
}))

const WINDOW = { months: 6, startDay: '2026-06-01', endDay: '2026-12-01' } as unknown as OverviewWindow
const STRIP = { left: 40, width: 400 }

function item(id: string, date: string): OverviewVisitItem {
  const visit = { id, type: 'outpatient', careDiscipline: 'western', date, icdCodes: [], status: 'finished' } as unknown as VisitRecord
  return { visit, abnormalCount: 0, testCount: 0, reportCount: 0, diagnosisCount: 0, medicationCount: 0 }
}

// Two visits a few days apart: their 24px hit areas overlap on a 400px strip.
const NEAR = [item('early', '2026-09-01'), item('late', '2026-09-05')]
const centreX = (date: string) => STRIP.left + (windowOffsetPercent(date, WINDOW)! / 100) * STRIP.width

function renderTimeline(selectedId: string | null = null) {
  const onSelect = jest.fn()
  render(<VisitTimeline items={NEAR} window={WINDOW} selectedId={selectedId} onSelect={onSelect} compact />)
  const group = screen.getByRole('group', { name: '就診時間軸' })
  group.getBoundingClientRect = () => ({ left: STRIP.left, width: STRIP.width } as DOMRect)
  const [early, late] = within(group).getAllByRole('button')
  return { onSelect, early: early!, late: late! }
}

describe('就診 timeline: overlapping hit areas', () => {
  it('keeps the two dots closer together than one hit area', () => {
    expect(centreX('2026-09-05') - centreX('2026-09-01')).toBeLessThan(24)
  })

  it('selects the visit whose dot is nearest the pointer, whichever button received the click', () => {
    const { onSelect, early, late } = renderTimeline()
    // The later button is drawn on top, so it receives a click on the earlier dot's centre.
    fireEvent.click(late, { detail: 1, clientX: centreX('2026-09-01') })
    expect(onSelect).toHaveBeenLastCalledWith('early')
    fireEvent.click(early, { detail: 1, clientX: centreX('2026-09-05') })
    expect(onSelect).toHaveBeenLastCalledWith('late')
  })

  it('does not deselect the selected visit when its neighbour is clicked', () => {
    const { onSelect, early } = renderTimeline('early')
    // The selected button sits on top and covers the neighbour's centre.
    fireEvent.click(early, { detail: 1, clientX: centreX('2026-09-05') })
    expect(onSelect).toHaveBeenLastCalledWith('late')
  })

  it('shows the tooltip of the visit a click at the same spot would select', () => {
    const { onSelect, early, late } = renderTimeline()
    const x = centreX('2026-09-01')
    // Hovering the earlier dot's centre lands on the later (top) button.
    fireEvent.mouseMove(late, { clientX: x })
    expect(late.getAttribute('title')).toBe(early.getAttribute('aria-label'))
    fireEvent.click(late, { detail: 1, clientX: x })
    expect(onSelect).toHaveBeenLastCalledWith('early')
    // Accessible names stay per marker.
    expect(late.getAttribute('aria-label')).toContain('2026/09/05')
    fireEvent.mouseLeave(late.parentElement!)
    expect(late.getAttribute('title')).toBe(late.getAttribute('aria-label'))
  })

  it('keyboard activation keeps the focused marker', () => {
    const { onSelect, early } = renderTimeline()
    fireEvent.click(early, { detail: 0, clientX: centreX('2026-09-05') })
    expect(onSelect).toHaveBeenLastCalledWith('early')
  })

  it('sizes the hit area in px so a smaller root font does not shrink it', () => {
    const { early } = renderTimeline()
    expect(early.className).toContain('h-[24px]')
    expect(early.className).toContain('w-[24px]')
    expect(early.className).not.toMatch(/\b[hw]-6\b/)
  })
})
