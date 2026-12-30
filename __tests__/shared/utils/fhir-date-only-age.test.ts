/**
 * FHIR date-only birth dates must stay on the written calendar day in every
 * time zone. `new Date('YYYY-MM-DD')` is UTC midnight, which is the previous
 * local day in negative-offset zones and shifts computed age.
 *
 * Run under TZ=Asia/Taipei, UTC, America/Los_Angeles, and Pacific/Kiritimati.
 */
import { calculateAge as calculateAgeFromDateUtils } from '@/src/shared/utils/date.utils'
import { calculateAge as calculateAgeFromFhirHelpers } from '@/src/shared/utils/fhir-helpers'
import { fhirDateOnlyCalendar } from '@/src/shared/utils/fhir-date-only'

function pinLocalNoon(year: number, monthIndex: number, day: number) {
  jest.useFakeTimers()
  jest.setSystemTime(new Date(year, monthIndex, day, 12, 0, 0))
}

describe('FHIR date-only age (timezone-independent)', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  describe('fhirDateOnlyCalendar', () => {
    it('keeps the written calendar day', () => {
      expect(fhirDateOnlyCalendar('1990-01-01')).toEqual({
        year: 1990,
        monthIndex: 0,
        day: 1,
      })
    })

    it('reads year and year-month without inventing a later day', () => {
      expect(fhirDateOnlyCalendar('1990')).toEqual({
        year: 1990,
        monthIndex: 0,
        day: 1,
      })
      expect(fhirDateOnlyCalendar('1990-06')).toEqual({
        year: 1990,
        monthIndex: 5,
        day: 1,
      })
    })

    it('keeps years below 0100 and skipped local calendar days', () => {
      expect(fhirDateOnlyCalendar('0099-06-15')).toEqual({
        year: 99,
        monthIndex: 5,
        day: 15,
      })
      expect(fhirDateOnlyCalendar('1994-12-31')).toEqual({
        year: 1994,
        monthIndex: 11,
        day: 31,
      })
    })

    it('leaves date-times and rolled invalid days to the existing Date parser', () => {
      expect(fhirDateOnlyCalendar('1990-01-01T00:00:00Z')).toBeNull()
      expect(fhirDateOnlyCalendar('1990-02-31')).toBeNull()
    })
  })

  describe.each([
    ['date.utils', calculateAgeFromDateUtils, 'Unknown'],
    ['fhir-helpers', calculateAgeFromFhirHelpers, 'N/A'],
  ] as const)('%s calculateAge', (_name, calculateAge, missing) => {
    describe('pinned to 2026-01-01 local noon', () => {
      beforeEach(() => {
        pinLocalNoon(2026, 0, 1)
      })

      it('counts the birthday today', () => {
        expect(calculateAge('1990-01-01')).toBe('36')
      })

      it('does not count a birthday tomorrow', () => {
        expect(calculateAge('1990-01-02')).toBe('35')
      })

      it('counts a birthday yesterday', () => {
        expect(calculateAge('1989-12-31')).toBe('36')
      })

      it('keeps a New Year birthday on 1 January', () => {
        // UTC-midnight parsing reads 1990-01-01 as 1989-12-31 in US Pacific,
        // which would report 37 on the morning of 2026-01-01.
        expect(calculateAge('1990-01-01')).toBe('36')
      })
    })

    describe('pinned to 2026-06-15 local noon', () => {
      beforeEach(() => {
        pinLocalNoon(2026, 5, 15)
      })

      it('counts the birthday today', () => {
        expect(calculateAge('1996-06-15')).toBe('30')
      })

      it('does not count a birthday tomorrow', () => {
        expect(calculateAge('1996-06-16')).toBe('29')
      })

      it('counts a birthday yesterday', () => {
        expect(calculateAge('1996-06-14')).toBe('30')
      })
    })

    describe('pinned to 2026-12-31 local noon', () => {
      beforeEach(() => {
        pinLocalNoon(2026, 11, 31)
      })

      it('counts a birthday on a day Pacific/Kiritimati skipped in 1994', () => {
        expect(calculateAge('1994-12-31')).toBe('32')
      })

      it('keeps a year-0099 birthday in year 0099', () => {
        expect(calculateAge('0099-06-15')).toBe('1927')
      })
    })

    it('returns the missing-date label when no birth date is given', () => {
      expect(calculateAge(undefined)).toBe(missing)
    })
  })
})
