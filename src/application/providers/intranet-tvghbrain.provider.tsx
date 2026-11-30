'use client'

import { ReactNode, useEffect } from 'react'
import {
  createVghtpeTvghbrainGatewayRuntimeProfile,
  VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID,
  VGTPE_TVGHBRAIN_GATEWAY_PROFILE_ID,
} from '@/src/application/launch/medcloud-launch-context'
import { useAiConfigStore } from '@/src/application/stores/ai-config.store'
import { MODEL_PREF_DEFAULTS, useModelPrefsStore } from '@/src/application/stores/model-prefs.store'
import { useSummaryPrefsStore } from '@/src/application/stores/medical-summary-prefs.store'
import { useSafetyPrefsStore } from '@/src/application/stores/safety-prefs.store'
import { MEDICAL_SUMMARY_MODEL_ID } from '@/src/core/use-cases/medical-summary/generate-medical-summary.use-case'
import { SAFETY_ALERTS_MODEL_ID } from '@/src/core/use-cases/safety-alerts/generate-safety-alerts.use-case'
import { localNetworkPermission } from '@/src/shared/utils/local-network-permission'

const PROBE_TIMEOUT_MS = 8000

/** Like the DDI tab's interaction check: a public page cannot see that it is
 * on the hospital network, so reaching the hospital AI gateway is the sign.
 * `/health` needs no sign-in and carries no patient data. The probe runs only
 * when the browser reports local-network access as already granted, so it
 * never adds a permission prompt of its own. */
export async function intranetAiGatewayReachable(
  origin: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<boolean> {
  const permission = await localNetworkPermission(origin)
  // Unknown (no permission API, or the query failed) is not consent either.
  if (permission?.state !== 'granted') return false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  try {
    const response = await fetchImpl(`${origin}/health`, {
      signal: controller.signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
    })
    return response.ok
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

function resetGatewayModelPreferences(): void {
  const id = VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID
  const modelPrefs = useModelPrefsStore.getState()
  if (modelPrefs.prefs.chat === id) modelPrefs.setModelFor('chat', MODEL_PREF_DEFAULTS.chat)
  if (modelPrefs.prefs.insights === id) modelPrefs.setModelFor('insights', MODEL_PREF_DEFAULTS.insights)
  const summaryPrefs = useSummaryPrefsStore.getState()
  if (summaryPrefs.modelId === id) summaryPrefs.setModelId(MEDICAL_SUMMARY_MODEL_ID)
  const safetyPrefs = useSafetyPrefsStore.getState()
  if (safetyPrefs.modelId === id) safetyPrefs.setModelId(SAFETY_ALERTS_MODEL_ID)
}

/** Adds TVGHBrain through the hospital AI gateway as one more model choice
 * when the gateway is reachable. The key stays on the VM; the direct,
 * Extension-provisioned TVGHBrain is untouched. */
export function IntranetTvghbrainProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    const origin = process.env.NEXT_PUBLIC_INTRANET_AI_ORIGIN
    if (!origin) return
    let active = true
    void intranetAiGatewayReachable(origin).then((reachable) => {
      if (!active) return
      if (reachable) {
        useAiConfigStore.getState().setRuntimeOpenAiCompatibleProfile(
          createVghtpeTvghbrainGatewayRuntimeProfile(origin), { append: true },
        )
      } else {
        resetGatewayModelPreferences()
      }
    })
    return () => {
      active = false
      useAiConfigStore.getState().clearRuntimeOpenAiCompatibleProfile(VGTPE_TVGHBRAIN_GATEWAY_PROFILE_ID)
    }
  }, [])
  return children
}
