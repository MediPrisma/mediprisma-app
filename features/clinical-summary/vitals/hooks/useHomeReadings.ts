"use client"

import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/src/application/providers/auth.provider'
import type { HomeLookupQuery } from '../utils/home-measurement-link'
import { currentIdToken, fetchHomeReadings, type HomeLookup } from '../utils/home-measurement-readings'

/**
 * What the home-measurement service says about one patient. Shared, so the
 * vitals card and the copy panel show the same week from one request. Kept
 * under the account and the exact question (a name first, then the 病歷號 once
 * the hospital's records arrive): an answer never follows one patient into the
 * next, or one account into another. In memory only. "Unknown" (off the
 * hospital network, say) is asked again the next time something needs it.
 */
export function useHomeReadings(query: HomeLookupQuery | null): HomeLookup & { isLoading: boolean } {
  const { user } = useAuth()
  const { data, isLoading } = useQuery({
    queryKey: ['home-readings', user?.uid ?? null, query],
    queryFn: () => fetchHomeReadings(query!, currentIdToken),
    enabled: query !== null,
    staleTime: ({ state }) => (!state.data || state.data.readings === 'unknown' ? 0 : 5 * 60 * 1000),
  })
  return { ...(query && data ? data : { readings: 'unknown', bp: null }), isLoading }
}
