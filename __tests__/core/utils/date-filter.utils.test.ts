import {
  resolveSinceLastVisitCutoff,
  makeTimeRangeTest,
  SINCE_LAST_VISIT,
} from '@/src/core/utils/date-filter.utils'

const enc = (start: string) => ({ period: { start } })

describe('resolveSinceLastVisitCutoff', () => {
  it('returns the previous distinct visit day (2nd most recent)', () => {
    const encounters = [enc('2026-06-01'), enc('2026-03-15'), enc('2025-01-01')]
    expect(resolveSinceLastVisitCutoff(encounters)).toBe('2026-03-15')
  })

  it('collapses same-day visits so the cutoff is a genuinely earlier day', () => {
    const encounters = [enc('2026-06-01T09:00'), enc('2026-06-01T14:00'), enc('2026-02-01')]
    expect(resolveSinceLastVisitCutoff(encounters)).toBe('2026-02-01')
  })

  it('with a single visit day, uses that day', () => {
    expect(resolveSinceLastVisitCutoff([enc('2026-06-01'), enc('2026-06-01')])).toBe('2026-06-01')
  })

  it('with no visits, returns undefined', () => {
    expect(resolveSinceLastVisitCutoff([])).toBeUndefined()
    expect(resolveSinceLastVisitCutoff(null)).toBeUndefined()
  })
})

describe('makeTimeRangeTest — sinceLastVisit', () => {
  const encounters = [enc('2026-06-01'), enc('2026-03-15'), enc('2025-01-01')]

  it('keeps data on/after the previous visit day, drops older', () => {
    const test = makeTimeRangeTest(SINCE_LAST_VISIT, { encounters })
    expect(test('2026-06-10')).toBe(true) // after latest visit
    expect(test('2026-03-15')).toBe(true) // exactly the cutoff day
    expect(test('2026-03-14')).toBe(false) // day before cutoff
    expect(test('2025-06-01')).toBe(false) // well before
  })

  it('does not claim an undated item belongs inside a bounded event window', () => {
    const test = makeTimeRangeTest(SINCE_LAST_VISIT, { encounters })
    expect(test(undefined)).toBe(false)
  })

  it('with no encounters, does not silently turn the bounded filter into all-time', () => {
    const test = makeTimeRangeTest(SINCE_LAST_VISIT, { encounters: [] })
    expect(test('2000-01-01')).toBe(false)
  })

  it('excludes future-dated data', () => {
    const test = makeTimeRangeTest(SINCE_LAST_VISIT, { encounters })
    expect(test('2999-01-01')).toBe(false)
  })

  it('falls through to wall-clock ranges for non-event values', () => {
    // 'all' always true; a bogus range defaults to true (lenient)
    expect(makeTimeRangeTest('all', { encounters })('1999-01-01')).toBe(true)
  })
})

describe('makeTimeRangeTest — sinceLastVisit uses the Taipei calendar day', () => {
  const encounters = [enc('2026-12-15'), enc('2026-11-01')]

  afterEach(() => {
    jest.useRealTimers()
  })

  // 01:00 Taipei is still the previous UTC day; 23:30 Taipei is the same UTC day.
  // Both instants are 2027-01-01 in Taiwan, so a result dated that day stays in
  // the window and the next calendar day is still treated as future.
  it.each([
    '2027-01-01T01:00:00+08:00',
    '2027-01-01T23:30:00+08:00',
  ])('at %s keeps Taipei today and drops the next day', (instant) => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date(instant))
    const test = makeTimeRangeTest(SINCE_LAST_VISIT, { encounters })
    expect(test('2026-12-31')).toBe(true)
    expect(test('2027-01-01')).toBe(true)
    expect(test('2027-01-02')).toBe(false)
  })
})
