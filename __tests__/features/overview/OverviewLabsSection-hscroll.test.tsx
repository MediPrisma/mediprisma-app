// 總覽 → 檢驗: the card holds every collection day and scrolls sideways,
// opening on the newest ones, with a 「‹ n」 pill counting the days hidden to
// the left.
import { act, fireEvent, render, within } from '@testing-library/react'
import { zhTW } from '@/src/shared/i18n/locales/zh-TW'
import { OverviewLabsSection } from '@/features/clinical-summary/overview/components/OverviewLabsSection'
import type { OverviewLabRow, OverviewLabsData } from '@/features/clinical-summary/overview/hooks/useOverviewData'
import { useOutpatientPrefsStore } from '@/src/application/stores/outpatient-prefs.store'

jest.mock('@/src/application/providers/language.provider', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { zhTW: translations } = require('@/src/shared/i18n/locales/zh-TW')
  return { useLanguage: () => ({ t: translations, locale: 'zh-TW' }) }
})
jest.mock('@/src/application/providers/audience.provider', () => ({
  useAudience: () => ({ audience: 'medical' }),
}))
jest.mock('@/src/application/providers/auth.provider', () => ({
  useAuth: () => ({ user: { uid: 'doc-1' }, anonymousUid: null }),
}))
jest.mock('@/src/application/providers/right-panel.provider', () => ({
  useRightPanel: () => ({ revealTab: jest.fn() }),
}))

// jsdom has no layout. The card's scroller reports a 472px content width —
// a 112px name column plus five 72px date columns — and its scroll width is
// the grid's own declared width.
const CARD_WIDTH = 472
const COLUMN = 72
const isScroller = (element: Element) => element.getAttribute('role') === 'region'
const scrollLefts = new WeakMap<Element, number>()
const gridWidth = (element: Element) => parseFloat((element.firstElementChild as HTMLElement | null)?.style.width ?? '') || CARD_WIDTH
const maxScroll = (element: Element) => Math.max(0, gridWidth(element) - CARD_WIDTH)
const descriptors: Record<string, PropertyDescriptor | undefined> = {}

beforeAll(() => {
  jest.useFakeTimers({
    now: new Date('2026-11-07T12:00:00+08:00'),
    doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate',
      'queueMicrotask', 'nextTick', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
      'cancelIdleCallback', 'hrtime', 'performance'],
  })
  for (const key of ['clientWidth', 'scrollWidth', 'scrollLeft', 'scrollTo']) {
    descriptors[key] = Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)
      ?? Object.getOwnPropertyDescriptor(Element.prototype, key)
  }
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) { return isScroller(this) ? CARD_WIDTH : 0 },
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
    configurable: true,
    get(this: HTMLElement) { return isScroller(this) ? gridWidth(this) : 0 },
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollLeft', {
    configurable: true,
    get(this: HTMLElement) { return scrollLefts.get(this) ?? 0 },
    set(this: HTMLElement, value: number) {
      scrollLefts.set(this, Math.min(Math.max(0, value), isScroller(this) ? maxScroll(this) : 0))
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    value(this: HTMLElement, options: ScrollToOptions) {
      this.scrollLeft = options.left ?? 0
      this.dispatchEvent(new Event('scroll'))
    },
  })
})
afterAll(() => {
  jest.useRealTimers()
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, key, descriptor)
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
  }
})
beforeEach(() => {
  useOutpatientPrefsStore.setState({ byUser: {} })
})

// Twelve collection days, oldest first; CREA on every one of them.
const DAYS = ['01-10', '02-10', '03-10', '04-10', '05-10', '06-10', '07-10', '08-10', '09-10', '10-10', '11-01', '11-05']
  .map((monthDay) => `2026-${monthDay}`)

function data(days: string[]): OverviewLabsData {
  const row: OverviewLabRow = {
    mapKey: 'chem:CREA',
    categoryId: 'chem',
    categoryLabel: '生化',
    testKey: 'CREA',
    name: 'CREA',
    isPinned: false,
    hasAbnormal: false,
    cells: days.map((_, index) => ({ value: `${10 + index}.5` })),
  }
  return {
    columns: days.map((day) => ({ day })),
    rows: [row],
    pinnedRowCount: 0,
    hiddenDayCount: 0,
    resultCount: days.length,
    abnormalCount: 0,
    unpivotedCount: 0,
    navResourceId: 'o1',
  }
}

function renderCard(days: string[] = DAYS, bounded = true) {
  render(<OverviewLabsSection data={data(days)} fit={{ bounded }} />)
  const card = within(document.getElementById('overview-section-labs')!)
  return { card, scroller: card.getByRole('region', { name: zhTW.overview.sections.labs }) }
}

const earlier = (count: number) => `更早的 ${count} 次採檢`
const scrollTo = (scroller: HTMLElement, left: number) => act(() => {
  scroller.scrollLeft = left
  fireEvent.scroll(scroller)
})

describe('OverviewLabsSection — card scrolls sideways over every collection day', () => {
  it('renders every day, opens on the newest five, and counts the seven before them', () => {
    const { card, scroller } = renderCard()
    for (const day of DAYS) expect(card.getByText(`${day.slice(5, 7)}/${day.slice(8, 10)}`)).toBeInTheDocument()
    // Each date column is exactly one fifth of what is left beside the names.
    expect((scroller.firstElementChild as HTMLElement).style.width).toBe(`${112 + DAYS.length * COLUMN}px`)
    expect(scroller.scrollLeft).toBe(7 * COLUMN)
    expect(card.getByRole('button', { name: earlier(7) })).toHaveTextContent('‹7')
    expect(card.queryByRole('button', { name: '回到最新' })).toBeNull()
    expect(scroller.style.scrollSnapType).toBe('x proximity')
  })

  it('keeps the newest values as they were', () => {
    const { card } = renderCard()
    for (const value of ['17.5', '18.5', '19.5', '20.5', '21.5']) expect(card.getByText(value)).toBeInTheDocument()
  })

  it('counts the hidden days from the scroll position and offers the way back', () => {
    const { card, scroller } = renderCard()
    scrollTo(scroller, 2 * COLUMN)
    expect(card.getByRole('button', { name: earlier(2) })).toBeInTheDocument()
    expect(card.getByRole('button', { name: '回到最新' })).toBeInTheDocument()
    scrollTo(scroller, 0)
    expect(card.queryByRole('button', { name: /^更早的/ })).toBeNull()
    expect(card.getByRole('button', { name: '回到最新' })).toBeInTheDocument()
  })

  it('pages one card-width back with 「‹」 and returns to the newest with 「›」', () => {
    const { card, scroller } = renderCard()
    fireEvent.click(card.getByRole('button', { name: earlier(7) }))
    expect(scroller.scrollLeft).toBe(2 * COLUMN)
    expect(card.getByRole('button', { name: earlier(2) })).toBeInTheDocument()
    fireEvent.click(card.getByRole('button', { name: '回到最新' }))
    expect(scroller.scrollLeft).toBe(7 * COLUMN)
    expect(card.queryByRole('button', { name: '回到最新' })).toBeNull()
  })

  it('reserves no scrollbar gutter on the scroller, so its width is the width the columns fill', () => {
    // Chrome scrolls content into a `scrollbar-gutter: stable` gutter that
    // clientWidth leaves out: the columns were sized to clientWidth, the card
    // came to rest a gutter's width short of the right edge, and a sliver of
    // an older column showed beside the name column. Size the columns from
    // the scroller's clientWidth and give it no gutter.
    const { scroller } = renderCard()
    expect(scroller.className).not.toMatch(/scrollbar-gutter/)
    expect(scroller.style.scrollbarGutter ?? '').toBe('')
  })

  it('measures the card when the table first mounts after an empty 「自訂」 list gets a pin', () => {
    // The empty state has no scroller, and adding a pin changes neither the
    // mode nor the row count: the width must be read when the scroller mounts.
    useOutpatientPrefsStore.getState().update('doc-1', { pinnedLabs: [], labMode: 'mine' })
    render(<OverviewLabsSection data={data(DAYS)} fit={{ bounded: true }} />)
    const card = within(document.getElementById('overview-section-labs')!)
    expect(card.queryByRole('region', { name: zhTW.overview.sections.labs })).toBeNull()
    act(() => {
      useOutpatientPrefsStore.getState().update('doc-1', { pinnedLabs: ['chem:CREA'], labMode: 'mine' })
    })
    const scroller = card.getByRole('region', { name: zhTW.overview.sections.labs })
    expect(scroller.scrollLeft).toBe(7 * COLUMN)
    expect(card.getByRole('button', { name: earlier(7) })).toBeInTheDocument()
  })

  it('scrolls sideways in the stacked layout too', () => {
    const { card, scroller } = renderCard(DAYS, false)
    expect(scroller.scrollLeft).toBe(7 * COLUMN)
    expect(card.getByRole('button', { name: earlier(7) })).toBeInTheDocument()
  })

  it('shows no pills and keeps stretching columns when every day already fits', () => {
    const { card, scroller } = renderCard(DAYS.slice(-3))
    for (const label of ['10/10', '11/01', '11/05']) expect(card.getByText(label)).toBeInTheDocument()
    expect((scroller.firstElementChild as HTMLElement).style.gridTemplateColumns).toBe('7rem repeat(3, minmax(0, 1fr))')
    expect(scroller.style.scrollSnapType).toBe('')
    expect(card.queryByRole('button', { name: /^更早的/ })).toBeNull()
    expect(card.queryByRole('button', { name: '回到最新' })).toBeNull()
  })
})
