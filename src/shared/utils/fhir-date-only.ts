/**
 * Calendar fields from a FHIR `date` (YYYY, YYYY-MM, or YYYY-MM-DD).
 *
 * Age must not turn a birth date into a `Date` instant:
 *  - `new Date('YYYY-MM-DD')` is UTC midnight, the previous local day behind UTC.
 *  - `new Date(year, month, day)` still fails for years 0001–0099 (mapped to
 *    1901–1999) and for calendar days some zones skipped, such as
 *    Pacific/Kiritimati 1994-12-31.
 *
 * Invalid calendar days such as 1990-02-31 return null so callers can keep the
 * existing `new Date(...)` rollover path.
 */
const FHIR_DATE_ONLY =
  /^(\d{4})(?:-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?)?$/

export type FhirBirthCalendar = {
  year: number
  monthIndex: number
  day: number
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
    return leap ? 29 : 28
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31
}

export function fhirDateOnlyCalendar(value: string): FhirBirthCalendar | null {
  const match = FHIR_DATE_ONLY.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = match[2] === undefined ? 1 : Number(match[2])
  const day = match[3] === undefined ? 1 : Number(match[3])
  if (day > daysInMonth(year, month)) return null
  return { year, monthIndex: month - 1, day }
}

/**
 * Birth calendar for age. Valid FHIR date-only values keep the written
 * year/month/day. Date-times and invalid calendar days keep `new Date(value)`.
 */
export function birthCalendarForAge(value: string): FhirBirthCalendar & { time: number } {
  const parts = fhirDateOnlyCalendar(value)
  if (parts) return { ...parts, time: 0 }
  const birth = new Date(value)
  return {
    year: birth.getFullYear(),
    monthIndex: birth.getMonth(),
    day: birth.getDate(),
    time: birth.getTime(),
  }
}
