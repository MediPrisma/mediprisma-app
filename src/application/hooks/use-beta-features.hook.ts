'use client'

// One answer to "does this visitor get Beta features?", for every surface that
// asks: the right-panel tab gate, the Settings switch, and the guided tour.
//
// Two rules live here rather than in each caller.
//
// 1. No sign-in requirement. The switch in 設定 → 顯示與關於 is the whole gate
//    (owner decision, 2026-09). A not-signed-in visitor stores the answer under
//    the anonymous Firebase uid when there is one, and under a fixed guest key
//    when there is not, so the switch remembers itself either way.
//    Signed-in preferences are synchronized by AuthProvider; this hook reads
//    the same local cache on every surface without adding more cloud listeners.
//
// 2. No route is outside the Beta term. Every Medcloud hand-off
//    (`medcloud2=auto`, with or without `site=vghtpe`) offers and honours the
//    switch exactly as a plain visit does (owner decision, 2026-12-04). Nothing
//    turns on by itself: a browser that never turned the switch on sees no Beta
//    surface on any route.
//
// The stored answer is persisted browser state, so it is resolved after
// hydration: reading it during the first render would make it diverge from the
// prerendered HTML.

import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/src/application/providers/auth.provider'
import {
  resolveBetaFeaturesKey,
  useBetaFeaturesStore,
} from '@/src/application/stores/beta-features.store'

export interface BetaFeaturesPreference {
  /** Whether Beta features are on for this visitor, right now. */
  enabled: boolean
  /** Whether the opt-in switch may be shown (false only before hydration). */
  offered: boolean
  /** The `enabledByUser` key this visitor's answer is stored under. */
  storageKey: string
  syncError: boolean
  setEnabled: (enabled: boolean) => void
}

export function useBetaFeatures(): BetaFeaturesPreference {
  const { user, anonymousUid } = useAuth()
  const storageKey = resolveBetaFeaturesKey(user?.uid, anonymousUid)
  const storedEnabled = useBetaFeaturesStore((state) => state.enabledByUser[storageKey] === true)
  const syncError = useBetaFeaturesStore((state) => Boolean(user && state.syncErrors[storageKey]))
  const setBetaFeaturesEnabled = useBetaFeaturesStore((state) => state.setBetaFeaturesEnabled)
  const [hydrated, setHydrated] = useState(false)

  useEffect(() => {
    // Marking the client as running after hydration is exactly what this
    // effect is for; it cannot run during render without diverging from the
    // server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHydrated(true)
  }, [])

  const setEnabled = useCallback((enabled: boolean) => {
    setBetaFeaturesEnabled(storageKey, enabled)
  }, [setBetaFeaturesEnabled, storageKey])

  return {
    enabled: hydrated && storedEnabled,
    offered: hydrated,
    storageKey,
    syncError,
    setEnabled,
  }
}
