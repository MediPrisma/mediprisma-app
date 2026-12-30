/**
 * Parse a FHIR `date` (YYYY, YYYY-MM, or YYYY-MM-DD) as a local calendar date.
 *
 * `new Date('YYYY-MM-DD')` is specified as UTC midnight. In negative-offset
 * zones that instant is the previous local evening, so local getters read the
 * day before the source wrote. Callers that compute age from those getters
 * then treat the birthday as already reached.
 *
 * Returns null when `value` is not a FHIR date-only string so callers can keep
 * their existing `new Date(...)` path for date-times and other shapes.
 */
const FHIR_DATE_ONLY =
  /^(\d{4})(?:-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?)?$/

export function parseFhirDateOnly(value: string): Date | null {
  const match = FHIR_DATE_ONLY.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = match[2] === undefined ? 0 : Number(match[2]) - 1
  const day = match[3] === undefined ? 1 : Number(match[3])
  return new Date(year, month, day)
}

/** FHIR date-only → local calendar; anything else keeps `new Date(value)`. */
export function parseFhirBirthDate(value: string): Date {
  return parseFhirDateOnly(value) ?? new Date(value)
}
