// 連不到院內 AI 時「改用雲端 Gemini」的決定（#773）。
//
// 決定存在這個分頁的 sessionStorage：同一個工作階段換病人、重新整理都不再問；
// 新分頁（新的工作階段）重新判定。只記決定，不記病人或請求內容。
import { create } from 'zustand'

export type IntranetFallbackDecision = 'ask' | 'gemini' | 'keep'

const STORAGE_KEY = 'mediprisma.intranet-fallback.v1'

function readDecision(): IntranetFallbackDecision {
  try {
    const value = typeof window === 'undefined' ? null : window.sessionStorage.getItem(STORAGE_KEY)
    return value === 'gemini' || value === 'keep' ? value : 'ask'
  } catch {
    return 'ask'
  }
}

function writeDecision(decision: IntranetFallbackDecision): void {
  try {
    if (decision === 'ask') window.sessionStorage.removeItem(STORAGE_KEY)
    else window.sessionStorage.setItem(STORAGE_KEY, decision)
  } catch { /* 存不進去就只在這次頁面有效 */ }
}

interface IntranetFallbackState {
  decision: IntranetFallbackDecision
  promptOpen: boolean
  /** 連不上院內 AI：還沒決定過才打開詢問；已開著或已決定都不再動。 */
  requestPrompt: () => void
  choose: (decision: Exclude<IntranetFallbackDecision, 'ask'>) => void
  /** 測試用：回到還沒決定。 */
  reset: () => void
}

export const useIntranetFallbackStore = create<IntranetFallbackState>((set, get) => ({
  decision: readDecision(),
  promptOpen: false,
  requestPrompt: () => {
    if (get().decision !== 'ask' || get().promptOpen) return
    set({ promptOpen: true })
  },
  choose: (decision) => {
    writeDecision(decision)
    set({ decision, promptOpen: false })
  },
  reset: () => {
    writeDecision('ask')
    set({ decision: 'ask', promptOpen: false })
  },
}))
