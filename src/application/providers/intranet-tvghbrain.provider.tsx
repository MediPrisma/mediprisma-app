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
import { currentLaunchSite } from '@/src/shared/utils/launch-site'
import { MEDICAL_SUMMARY_MODEL_ID } from '@/src/core/use-cases/medical-summary/generate-medical-summary.use-case'
import { SAFETY_ALERTS_MODEL_ID } from '@/src/core/use-cases/safety-alerts/generate-safety-alerts.use-case'
import { localNetworkPermission } from '@/src/shared/utils/local-network-permission'
import { reportIntranetConnectionOutcome, type IntranetConnectionOutcome } from '@/src/shared/utils/intranet-connection'

const PROBE_TIMEOUT_MS = 8000

/** Like the DDI tab's interaction check: a public page cannot see that it is
 * on the hospital network, so reaching the hospital AI gateway is the sign.
 * `/health` needs no sign-in and carries no patient data. The probe runs only
 * when the browser reports local-network access as already granted, so it
 * never adds a permission prompt of its own.
 *
 * The outcome is one of four (see intranet-connection.ts): not-authorized
 * (no request was made), unreachable (could not connect, or timed out), error
 * (the gateway answered with a failure) or ok. It is also reported, so the
 * same signal as a failed request can drive what the page shows. */
export async function intranetAiGatewayStatus(
  origin: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<IntranetConnectionOutcome> {
  const permission = await localNetworkPermission(origin)
  // Unknown (no permission API, or the query failed) is not consent either.
  if (permission?.state !== 'granted') {
    reportIntranetConnectionOutcome('not-authorized')
    return 'not-authorized'
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  let outcome: IntranetConnectionOutcome
  try {
    const response = await fetchImpl(`${origin}/health`, {
      signal: controller.signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
    })
    outcome = response.ok ? 'ok' : 'error'
  } catch {
    // Only this probe's own timer aborts it, so an abort is a timeout.
    outcome = 'unreachable'
  } finally {
    clearTimeout(timer)
  }
  reportIntranetConnectionOutcome(outcome)
  return outcome
}

export async function intranetAiGatewayReachable(
  origin: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<boolean> {
  return (await intranetAiGatewayStatus(origin, fetchImpl)) === 'ok'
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
    void intranetAiGatewayStatus(origin).then((status) => {
      if (!active) return
      // 院區入口上連不上：由「改用雲端 Gemini」詢問決定（#773）。維持院內時
      // 保留這個選擇，不悄悄改成雲端；改用時由讀取端覆寫，偏好不動。
      if (status === 'ok' || (status === 'unreachable' && currentLaunchSite() !== null)) {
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
