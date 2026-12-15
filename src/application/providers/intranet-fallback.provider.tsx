'use client'

// 連不到院內 AI 時詢問改用雲端 Gemini（#773，計劃「連不到院內模型時」）。
//
// - 只對「連不上或逾時」反應；未授權區域網路存取、401、額度用完、5xx 都不問。
// - 只在有院區的入口（`?site=`）問；沒帶院區的頁面在院外本來就連不到院內。
// - 進入時探測失敗、使用中請求連不上用同一個詢問；同時多個失敗只問一次。
// - 同意後只換之後要用的模型，不自動重送剛失敗的請求（Luna 可能已扣款）。
// - 改用是這個分頁的覆寫，不寫入持久的模型偏好。
import { ReactNode, useEffect } from 'react'
import { useIntranetFallbackStore } from '@/src/application/stores/intranet-fallback.store'
import { onIntranetConnectionOutcome } from '@/src/shared/utils/intranet-connection'
import { currentLaunchSite } from '@/src/shared/utils/launch-site'

export { isIntranetModelId } from '@/src/application/stores/intranet-fallback.model'

/** 這個工作階段只決定一次：對話框關閉時的回呼不會蓋掉剛按下的選擇。 */
export function chooseIntranetFallback(decision: 'gemini' | 'keep'): void {
  if (useIntranetFallbackStore.getState().decision !== 'ask') return
  // 只記決定；各功能讀模型時套用（intranet-fallback.model.ts），不改寫偏好。
  useIntranetFallbackStore.getState().choose(decision)
}

export function IntranetFallbackProvider({ children }: { children: ReactNode }) {
  useEffect(() => onIntranetConnectionOutcome((outcome) => {
    if (outcome !== 'unreachable' || currentLaunchSite() === null) return
    useIntranetFallbackStore.getState().requestPrompt()
  }), [])
  return children
}
