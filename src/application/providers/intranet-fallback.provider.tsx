'use client'

// 連不到院內 AI 時詢問改用雲端 Gemini（#773，計劃「連不到院內模型時」）。
//
// - 只對「連不上或逾時」反應；未授權區域網路存取、401、額度用完、5xx 都不問。
// - 只在有院區的入口（`?site=`）問；沒帶院區的頁面在院外本來就連不到院內。
// - 進入時探測失敗、使用中請求連不上用同一個詢問；同時多個失敗只問一次。
// - 同意後只換之後要用的模型，不自動重送剛失敗的請求（Luna 可能已扣款）。
import { ReactNode, useEffect } from 'react'
import {
  VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID,
  VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID,
} from '@/src/application/launch/medcloud-launch-context'
import { useMedcloudLaunchStore } from '@/src/application/launch/medcloud-launch.store'
import { useIntranetFallbackStore } from '@/src/application/stores/intranet-fallback.store'
import { MODEL_PREF_DEFAULTS, useModelPrefsStore } from '@/src/application/stores/model-prefs.store'
import { useSummaryPrefsStore } from '@/src/application/stores/medical-summary-prefs.store'
import { useSafetyPrefsStore } from '@/src/application/stores/safety-prefs.store'
import {
  REPORT_INTERPRETATION_DEFAULT_MODEL_ID,
  useReportInterpretationPrefsStore,
} from '@/src/application/stores/report-interpretation-prefs.store'
import { MEDICAL_SUMMARY_MODEL_ID } from '@/src/core/use-cases/medical-summary/generate-medical-summary.use-case'
import { SAFETY_ALERTS_MODEL_ID } from '@/src/core/use-cases/safety-alerts/generate-safety-alerts.use-case'
import { INTRANET_LUNA_ID, intranetGatewayAvailable } from '@/src/infrastructure/ai/interceptors/intranet-fetch'
import { onIntranetConnectionOutcome } from '@/src/shared/utils/intranet-connection'
import { currentLaunchSite } from '@/src/shared/utils/launch-site'

/** 走院內網路的模型：tvghbrain（直連、經 gateway），以及院內入口上的 Luna。 */
export function isIntranetModelId(modelId: string | null | undefined): boolean {
  if (!modelId) return false
  return modelId === VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID
    || modelId === VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID
    || (modelId === INTRANET_LUNA_ID && intranetGatewayAvailable())
}

/** 把目前選用的院內模型換成各功能預設的雲端 Gemini；其他選擇不動。 */
export function switchIntranetModelsToGemini(): void {
  const launch = useMedcloudLaunchStore.getState()
  if (isIntranetModelId(launch.runtimeModelId)) launch.setRuntimeModelId(MEDICAL_SUMMARY_MODEL_ID)
  const modelPrefs = useModelPrefsStore.getState()
  if (isIntranetModelId(modelPrefs.prefs.chat)) modelPrefs.setModelFor('chat', MODEL_PREF_DEFAULTS.chat)
  if (isIntranetModelId(modelPrefs.prefs.insights)) modelPrefs.setModelFor('insights', MODEL_PREF_DEFAULTS.insights)
  const summary = useSummaryPrefsStore.getState()
  if (isIntranetModelId(summary.modelId)) summary.setModelId(MEDICAL_SUMMARY_MODEL_ID)
  const safety = useSafetyPrefsStore.getState()
  if (isIntranetModelId(safety.modelId)) safety.setModelId(SAFETY_ALERTS_MODEL_ID)
  const report = useReportInterpretationPrefsStore.getState()
  if (isIntranetModelId(report.modelId)) report.setModelId(REPORT_INTERPRETATION_DEFAULT_MODEL_ID)
}

/** 這個工作階段只決定一次：對話框關閉時的回呼不會蓋掉剛按下的選擇。 */
export function chooseIntranetFallback(decision: 'gemini' | 'keep'): void {
  if (useIntranetFallbackStore.getState().decision !== 'ask') return
  if (decision === 'gemini') switchIntranetModelsToGemini()
  useIntranetFallbackStore.getState().choose(decision)
}

export function IntranetFallbackProvider({ children }: { children: ReactNode }) {
  useEffect(() => onIntranetConnectionOutcome((outcome) => {
    if (outcome !== 'unreachable' || currentLaunchSite() === null) return
    useIntranetFallbackStore.getState().requestPrompt()
  }), [])
  return children
}
