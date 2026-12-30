/**
 * FHIR date-only birth dates must stay on the written calendar day in every
 * time zone. `new Date('YYYY-MM-DD')` is UTC midnight, which is the previous
 * local day in negative-offset zones and shifts computed age.
 *
 * Run under TZ=Asia/Taipei, UTC, America/Los_Angeles, and Pacific/Kiritimati.
 */
import { calculateAge as calculateAgeFromDateUtils } from '@/src/shared/utils/date.utils'
import { calculateAge as calculateAgeFromFhirHelpers } from '@/src/shared/utils/fhir-helpers'
import { parseFhirDateOnly } from '@/src/shared/utils/fhir-date-only'

function pinLocalNoon(year: number, monthIndex: number, day: number) {
  jest.useFakeTimers()
  jest.setSystemTime(new Date(year, monthIndex, day, 12, 0, 0))
}

describe('FHIR date-only age (timezone-independent)', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  describe('parseFhirDateOnly', () => {
    it('keeps the written calendar day', () => {
      const parsed = parseFhirDateOnly('1990-01-01')
      expect(parsed).not.toBeNull()
      expect(parsed!.getFullYear()).toBe(1990)
      expect(parsed!.getMonth()).toBe(0)
      expect(parsed!.getDate()).toBe(1)
    })

    it('reads year and year-month on the local calendar', () => {
      const yearOnly = parseFhirDateOnly('1990')
      expect(yearOnly!.getFullYear()).toBe(1990)
      expect(yearOnly!.getMonth()).toBe(0)
      expect(yearOnly!.getDate()).toBe(1)

      const yearMonth = parseFhirDateOnly('1990-06')
      expect(yearMonth!.getFullYear()).toBe(1990)
      expect(yearMonth!.getMonth()).toBe(5)
      expect(yearMonth!.getDate()).toBe(1)
    })

    it('leaves date-times to the existing Date parser', () => {
      expect(parseFhirDateOnly('1990-01-01T00:00:00Z')).toBeNull()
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

    it('returns the missing-date label when no birth date is given', () => {
      expect(calculateAge(undefined)).toBe(missing)
    })
  })
})
