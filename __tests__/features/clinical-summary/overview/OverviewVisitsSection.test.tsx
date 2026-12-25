import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { OverviewVisitsSection } from '@/features/clinical-summary/overview/components/OverviewVisitsSection'
import type { OverviewVisitItem, OverviewVisitsData } from '@/features/clinical-summary/overview/hooks/useOverviewData'
import type { OverviewWindow } from '@/features/clinical-summary/overview/utils/overview-selectors'
import type { VisitRecord } from '@/features/clinical-summary/visit-history/hooks/useVisitHistory'

jest.mock('@/src/application/providers/language.provider', () => ({
  useLanguage: () => ({ locale: 'zh-TW', t: jest.requireActual('@/src/shared/i18n/locales/zh-TW').zhTW }),
}))
jest.mock('@/src/application/providers/auth.provider', () => ({
  useAuth: () => ({ user: null, anonymousUid: null }),
}))
let mockActiveSourceId: string | null = null
jest.mock('@/src/application/providers/right-detail.provider', () => ({
  useOptionalRightDetail: () => ({
    detail: mockActiveSourceId ? { sourceId: mockActiveSourceId, title: null, node: null } : null,
    showDetail: jest.fn(),
    toggleDetail: jest.fn(),
    clearDetail: jest.fn(),
  }),
}))

const WINDOW = { months: 6, startDay: '2026-06-01', endDay: '2026-12-01' } as unknown as OverviewWindow
const ROW_PX = 30
const VIEWPORT_PX = 240 // eight rows

// Twelve outpatient visits, newest first, one every two weeks.
function makeData(): OverviewVisitsData {
  const items: OverviewVisitItem[] = Array.from({ length: 12 }, (_, index) => {
    const day = new Date(Date.UTC(2026, 10, 28) - index * 14 * 86_400_000).toISOString().slice(0, 10)
    const visit = {
      id: `v${index}`,
      type: 'outpatient',
      careDiscipline: 'western',
      date: day,
      icdCodes: [{ code: 'I10', description: 'Hypertension' }],
      status: 'finished',
    } as unknown as VisitRecord
    return { visit, abnormalCount: 0, testCount: 0, reportCount: 0, diagnosisCount: 1, medicationCount: 0 }
  })
  return { items, count: items.length, emergencyCount: 0, inpatientCount: 0, outpatientCount: items.length }
}

function renderSection(bounded = true) {
  const { container } = render(
    <OverviewVisitsSection data={makeData()} window={WINDOW} fit={{ bounded }} />,
  )
  const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-overview-visit]'))
  const scroller = rows[0]!.parentElement!.parentElement!
  // jsdom has no layout: give the list scroller and its rows real geometry.
  let scrollTop = 0
  Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => scrollTop, set: (v) => { scrollTop = v } })
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: VIEWPORT_PX })
  scroller.getBoundingClientRect = () => ({ top: 100 } as DOMRect)
  const scrollTo = jest.fn()
  scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo
  rows.forEach((row, index) => {
    Object.defineProperty(row, 'offsetHeight', { configurable: true, value: ROW_PX - 4 })
    row.getBoundingClientRect = () => ({ top: 100 + index * ROW_PX - scrollTop } as DOMRect)
  })
  const dots = within(screen.getByRole('group', { name: '就診時間軸' })).getAllByRole('button')
  return { rows, scroller, scrollTo, dots, setScrollTop: (v: number) => { scrollTop = v } }
}

function setReducedMotion(reduce: boolean) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: reduce && query.includes('reduce'),
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
  })) as unknown as typeof window.matchMedia
}

beforeEach(() => {
  mockActiveSourceId = null
  setReducedMotion(false)
})

describe('就診 timeline → list', () => {
  it('scrolls the card list to a selected row that is out of view, leaving a row of context', () => {
    const { dots, rows, scrollTo } = renderSection()
    fireEvent.click(dots[10]!)
    expect(dots[10]).toHaveAttribute('aria-pressed', 'true')
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(scrollTo).toHaveBeenCalledWith({ top: 10 * ROW_PX - 30, behavior: 'smooth' })
    expect(rows[10]!.className).toContain('overview-row-flash')
  })

  it('does not scroll when the row is already fully visible', () => {
    const { dots, scrollTo, rows } = renderSection()
    fireEvent.click(dots[3]!)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(rows[3]!.className).toContain('border-primary/40')
  })

  it('scrolls back up to a row above the current scroll position', () => {
    const { dots, scrollTo, setScrollTop } = renderSection()
    setScrollTop(4 * ROW_PX)
    fireEvent.click(dots[1]!)
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' })
  })

  it('does not scroll on deselect', () => {
    const { dots, scrollTo } = renderSection()
    fireEvent.click(dots[10]!)
    scrollTo.mockClear()
    fireEvent.click(dots[10]!)
    expect(dots[10]).toHaveAttribute('aria-pressed', 'false')
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('jumps instantly under reduced motion', () => {
    setReducedMotion(true)
    const { dots, scrollTo } = renderSection()
    fireEvent.click(dots[11]!)
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'auto' }))
  })

  it('flashes the row once, then keeps only the selected state', () => {
    jest.useFakeTimers()
    try {
      const { dots, rows } = renderSection()
      fireEvent.click(dots[9]!)
      expect(rows[9]!.className).toContain('overview-row-flash')
      act(() => { jest.advanceTimersByTime(1000) })
      expect(rows[9]!.className).not.toContain('overview-row-flash')
      expect(rows[9]!.className).toContain('bg-primary/5')
    } finally {
      jest.useRealTimers()
    }
  })

  it('in the stacked layout lets the row scroll the page to the nearest edge', () => {
    const scrollIntoView = jest.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    try {
      const { dots, rows, scrollTo } = renderSection(false)
      fireEvent.click(dots[10]!)
      expect(scrollTo).not.toHaveBeenCalled()
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      expect(scrollIntoView.mock.contexts[0]).toBe(rows[10])
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' })
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it('marks the dot of the visit open on the right as pressed, without scrolling', () => {
    mockActiveSourceId = 'v7'
    const { dots, rows, scrollTo } = renderSection()
    expect(dots[7]).toHaveAttribute('aria-pressed', 'true')
    expect(dots.filter((dot) => dot.getAttribute('aria-pressed') === 'true')).toHaveLength(1)
    expect(rows[7]!.className).toContain('border-primary/40')
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('survives a selection whose visit has left the list', () => {
    const data = makeData()
    const { rerender } = render(<OverviewVisitsSection data={data} window={WINDOW} fit={{ bounded: true }} />)
    const group = () => screen.getByRole('group', { name: '就診時間軸' })
    fireEvent.click(within(group()).getAllByRole('button')[10]!)
    const without = { ...data, items: data.items.filter((item) => item.visit.id !== 'v10'), count: 11, outpatientCount: 11 }
    expect(() => rerender(<OverviewVisitsSection data={without} window={WINDOW} fit={{ bounded: true }} />)).not.toThrow()
    expect(within(group()).getAllByRole('button')).toHaveLength(11)
    expect(within(group()).getAllByRole('button').some((dot) => dot.getAttribute('aria-pressed') === 'true')).toBe(false)
  })
})
