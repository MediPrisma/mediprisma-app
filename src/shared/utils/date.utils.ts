// Date Utilities
export function formatDate(dateString: string | undefined, locale: string = 'en-US'): string {
  const unknown = locale.startsWith('zh') ? '未知日期' : 'Unknown'
  const invalid = locale.startsWith('zh') ? '日期無效' : 'Invalid date'
  if (!dateString) return unknown
  try {
    const date = new Date(dateString)
    if (Number.isNaN(date.getTime())) return invalid
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date)
  } catch {
    return invalid
  }
}

export function formatDateTime(dateString: string | undefined, locale: string = 'en-US'): string {
  if (!dateString) return locale.startsWith('zh') ? '未知' : 'Unknown'
  try {
    const date = new Date(dateString)
    if (Number.isNaN(date.getTime())) return locale.startsWith('zh') ? '日期無效' : 'Invalid date'
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date)
  } catch {
    return locale.startsWith('zh') ? '日期無效' : 'Invalid date'
  }
}

/**
 * Search tokens for a date: the date rendered in the common Gregorian formats
 * AND the ROC / 民國 equivalents (year − 1911), so a search box matches whether
 * the user types 2025/11/20 or 114/11/20 (also 114-11-20 / 1141120). Returns
 * plain strings; callers lowercase the haystack as usual.
 */
export function dateSearchTokens(dateString: string | undefined): string[] {
  if (!dateString) return []
  const d = new Date(dateString)
  if (Number.isNaN(d.getTime())) return []
  const y = d.getFullYear()
  const m = d.getMonth() + 1
  const day = d.getDate()
  const mp = String(m).padStart(2, '0')
  const dp = String(day).padStart(2, '0')
  const tokens = [
    d.toLocaleDateString(),  // locale default (e.g. 1/22/2026)
    `${y}/${m}/${day}`,      // 2025/11/20
    `${y}/${mp}/${dp}`,      // 2025/11/20 (padded)
    `${y}-${mp}-${dp}`,      // 2025-11-20
    `${m}/${day}`,           // 11/20
    `${mp}/${dp}`,           // 11/20 (padded)
    `${m}/${day}/${y}`,      // 11/20/2025
  ]
  const roc = y - 1911
  if (roc > 0) {
    tokens.push(
      `${roc}/${m}/${day}`,  // 114/11/20
      `${roc}/${mp}/${dp}`,  // 114/11/20 (padded)
      `${roc}-${mp}-${dp}`,  // 114-11-20
      `${roc}${mp}${dp}`,    // 1141120 (NHI compact)
      `${roc}/${mp}`,        // 114/11
    )
  }
  return tokens
}

export function isValidDate(dateString: string | undefined): boolean {
  if (!dateString) return false
  const date = new Date(dateString)
  return !isNaN(date.getTime())
}

function resolveClock(now: Date | number = new Date()): Date {
  return now instanceof Date ? now : new Date(now)
}

function validCalendarDay(year: number, month: number, day: number): boolean {
  const probe = new Date(year, month - 1, day)
  return probe.getFullYear() === year && probe.getMonth() === month - 1 && probe.getDate() === day
}

/** Calendar Y-M-D from a FHIR date, without treating YYYY-MM-DD as UTC midnight. */
export function parseBirthCalendar(birthDate: string): { year: number; month?: number; day?: number } | null {
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(birthDate)
  if (match) {
    const year = Number(match[1])
    const month = match[2] ? Number(match[2]) : undefined
    const day = match[3] ? Number(match[3]) : undefined
    if (month !== undefined && (month < 1 || month > 12)) return null
    if (day !== undefined && (month === undefined || !validCalendarDay(year, month, day))) return null
    return { year, month, day }
  }
  const parsed = new Date(birthDate)
  if (Number.isNaN(parsed.getTime())) return null
  return { year: parsed.getFullYear(), month: parsed.getMonth() + 1, day: parsed.getDate() }
}

export function calculateAge(birthDate?: string | null, now: Date | number = new Date()): string {
  if (!birthDate) return "Unknown"
  const birth = parseBirthCalendar(birthDate)
  if (!birth) return "Unknown"

  const today = resolveClock(now)
  let age = today.getFullYear() - birth.year
  if (birth.month !== undefined) {
    const monthDiff = today.getMonth() + 1 - birth.month
    if (monthDiff < 0 || (birth.day !== undefined && monthDiff === 0 && today.getDate() < birth.day)) {
      age -= 1
    }
  }
  return age >= 0
    ? `${birthDate.length < 10 ? '~' : ''}${age}`
    : "Unknown"
}

export type TimeRange = "all" | "24h" | "3d" | "1w" | "1m" | "3m" | "6m" | "1y" | "3y" | "5y" | "sinceLastVisit"

export function isWithinTimeRange(dateString: string | undefined, range: TimeRange, now: Date | number = new Date()): boolean {
  if (!dateString) return false
  const date = new Date(dateString)
  if (Number.isNaN(date.getTime())) return false

  // 'sinceLastVisit' needs the patient's encounter cadence, which this
  // stateless helper doesn't have — callers that support it use
  // makeTimeRangeTest instead. Here it degrades to 'all' (a safe superset)
  // rather than dropping every row.
  if (range === "all" || range === "sinceLastVisit") return true

  const clock = resolveClock(now)
  const startDate = new Date(clock)

  switch (range) {
    case "24h":
      startDate.setDate(clock.getDate() - 1)
      break
    case "3d":
      startDate.setDate(clock.getDate() - 3)
      break
    case "1w":
      startDate.setDate(clock.getDate() - 7)
      break
    case "1m":
      startDate.setMonth(clock.getMonth() - 1)
      break
    case "3m":
      startDate.setMonth(clock.getMonth() - 3)
      break
    case "6m":
      startDate.setMonth(clock.getMonth() - 6)
      break
    case "1y":
      startDate.setFullYear(clock.getFullYear() - 1)
      break
    case "3y":
      startDate.setFullYear(clock.getFullYear() - 3)
      break
    case "5y":
      startDate.setFullYear(clock.getFullYear() - 5)
      break
    default:
      return true
  }

  return date >= startDate && date <= clock
}
