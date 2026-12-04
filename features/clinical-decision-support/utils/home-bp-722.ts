// The home 722 for decision support, from the home-measurement service's CDSS
// endpoint (`POST /api/cdss/home-bp`): the same match as its patient page, and
// a 722 however short its week (the owner, 2026-11-07); one ending over three
// months ago the service does not return. Asked from the doctor's browser with
// their own sign-in, as the vitals card asks. Anything short of an answer is no
// 722, and the rules read the record as before.
//
// Handed to the profile builder as `homeBp722` (personalized-care-fhir's
// `applyHomeBp722`): it fills DP-03's home blood pressure and the treatment
// rules' blood pressure and heart rate. A home pair the physician types still
// wins. A week the service judges short, or built from days it could not all
// fetch, says so in the 722's own notice, which the pages print beside it.
import type { FhirCdssHomeBp722 } from '@voho0000/personalized-care-fhir'
import { HEALTH_APP_ORIGIN, type HomeLookupQuery } from '@/features/clinical-summary/vitals/utils/home-measurement-link'

/** The service's own words for a short or incomplete week, as the vitals card prints them. */
export const HOME_722_SHORT = '資料不足'
export const HOME_722_INCOMPLETE = '資料可能不完整'

export async function fetchCdssHomeBp722(
  query: HomeLookupQuery,
  getToken: () => Promise<string | null>,
  fetchImpl: typeof fetch = fetch,
): Promise<FhirCdssHomeBp722 | null> {
  try {
    const token = await getToken()
    if (!token) return null
    const res = await fetchImpl(`${HEALTH_APP_ORIGIN}/api/cdss/home-bp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(query),
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) return null
    const body = await res.json() as { homeBp?: unknown; dataComplete?: unknown }
    const home = body?.homeBp as (FhirCdssHomeBp722 & { sufficient?: unknown }) | null | undefined
    if (!home || typeof home !== 'object' || typeof home.notice?.text !== 'string') return null
    const notes = [home.sufficient === false && HOME_722_SHORT, body.dataComplete === false && HOME_722_INCOMPLETE].filter(Boolean)
    return notes.length ? { ...home, notice: { ...home.notice, text: `${home.notice.text}，${notes.join('，')}` } } : home
  } catch {
    return null
  }
}

/**
 * DP-03's home pair, when it is the 722, says which week and how much: the
 * pack names its basis only 「居家 722」 (the window is printed once on the page),
 * but the field is where the physician reads the number and decides whether to
 * type over it. A pair the physician typed keeps its own basis.
 */
export function withHome722Notice<M extends object>(model: M, facts: Record<string, { home722?: { notice: string } } | undefined> | undefined): M {
  const notice = facts?.homeBloodPressure?.home722?.notice
  const asks = (model as { measureAsks?: unknown }).measureAsks
  if (!notice || !Array.isArray(asks)) return model
  return {
    ...model,
    measureAsks: asks.map((ask: { id?: unknown; answer?: { basis?: unknown } }) => (
      ask?.id === 'home-bp' && ask.answer && typeof ask.answer.basis === 'string' && ask.answer.basis.startsWith('居家 722')
        ? { ...ask, answer: { ...ask.answer, basis: notice } }
        : ask
    )),
  }
}
