// Custom Hook: Auto-generate Insights
import { useEffect, useRef } from 'react'
import { getUserErrorMessage } from '@/src/core/errors'
import { isAutoRunEligibleModel } from '@/src/shared/constants/ai-models.constants'
import { MAX_AUTO_INSIGHT_MODULES } from '@/src/shared/constants/clinical-insights.constants'
import { isProgressiveAutoSummaryBlocked, useProgressiveImportStore } from '@/src/application/stores/progressive-import.store'
import { useIntranetFallbackStore } from '@/src/application/stores/intranet-fallback.store'
import { isIntranetModelId } from '@/src/application/stores/intranet-fallback.model'

/** Automatic runs one panel may start within one source scope. Covers a
 *  template or model change and its revert (A → B → A); anything beyond that
 *  is left to the manual Generate button instead of looping in the background. */
export const MAX_AUTO_ATTEMPTS_PER_PANEL = 3

interface Panel {
  id: string
  prompt?: string
  /** This panel's own template identity (prompt + output format + language).
   *  Falls back to `prompt`. Other panels' templates never affect this one. */
  promptSig?: string
  showInSummary?: boolean
  autoGenerate?: boolean
}

interface UseAutoGenerateProps {
  panels: Panel[]
  canGenerate: boolean
  context: string
  /** Identity of the authorized clinical source (patient, selected records,
   *  import revision). Only a change here starts a fresh set of automatic
   *  runs; the fitted context text itself is deliberately not part of it, so
   *  a value that flips back and forth cannot restart a run over and over. */
  scopeIdentity: string
  modelId: string
  runPanels: (panelIds: string[], options?: { automatic?: boolean }) => Promise<void>
  /** Current responses — a panel that already has output (this session OR
   *  restored from cache on reload) is NOT auto-run again. */
  responses?: Record<string, { text?: string } | undefined>
  panelStatus?: Record<string, { error?: unknown } | undefined>
  /** Changes when anonymous/sign-in/own-key access changes. A failed run is
   *  eligible once in the new access context, but never loops within one. */
  runScope: string
}

export function selectAutoGeneratePanelIds({
  panels,
  modelId,
  autoRunPanels,
  responses,
  failedPanelIds,
  limit = MAX_AUTO_INSIGHT_MODULES,
}: {
  panels: Panel[]
  modelId: string
  autoRunPanels: Set<string>
  responses?: Record<string, { text?: string } | undefined>
  failedPanelIds?: ReadonlySet<string>
  limit?: number
}): string[] {
  if (!isAutoRunEligibleModel(modelId)) return []
  return panels
    .filter((panel) => (
      panel.showInSummary === true &&
      panel.autoGenerate === true &&
      !autoRunPanels.has(panel.id) &&
      (!responses?.[panel.id]?.text?.trim() || failedPanelIds?.has(panel.id) === true)
    ))
    .slice(0, limit)
    .map((panel) => panel.id)
}

export function useAutoGenerate({
  panels,
  canGenerate,
  context,
  scopeIdentity,
  modelId,
  runPanels,
  responses,
  panelStatus,
  runScope,
}: UseAutoGenerateProps) {
  // Automatic attempts made in the current source scope. `keys` holds every
  // model + panel + own-template combination tried; `last` is what each panel
  // last ran with. Inputs that are not part of the key (fitted context, other
  // panels, an unfailed access scope) can never restart a panel. Returning to
  // an earlier template or model re-runs it, so a run for the abandoned one is
  // superseded instead of being shown under the current one — and the per-panel
  // cap bounds even that path if the value keeps flipping.
  const attempts = useRef<{
    scope: string
    keys: Set<string>
    last: Map<string, string>
    count: Map<string, number>
  }>({ scope: "", keys: new Set(), last: new Map(), count: new Map() })
  const progressiveBlocked = useProgressiveImportStore(() => isProgressiveAutoSummaryBlocked())
  const fallbackDecision = useIntranetFallbackStore((state) => state.decision)
  const previousModelId = useRef(modelId)

  // Auto-run panels with autoGenerate enabled when conditions are met
  useEffect(() => {
    if (progressiveBlocked || !canGenerate || !scopeIdentity || !context.trim() || panels.length === 0) {
      return
    }

    if (attempts.current.scope !== scopeIdentity) {
      attempts.current = { scope: scopeIdentity, keys: new Set(), last: new Map(), count: new Map() }
    }
    const { keys: tried, last, count } = attempts.current
    const attemptKey = (panel: Panel) =>
      `${modelId}\u0000${panel.id}\u0000${panel.promptSig ?? panel.prompt ?? ""}`
    // A failed panel may retry once per access scope (sign-in, own key), so a
    // scope that flips back and forth still cannot loop.
    const retryKey = (panel: Panel) => `${attemptKey(panel)}\u0000${runScope}`
    const failedPanelIds = new Set(
      panels.filter((panel) => panelStatus?.[panel.id]?.error).map((panel) => panel.id),
    )
    if (fallbackDecision === 'gemini' && isIntranetModelId(previousModelId.current) && !isIntranetModelId(modelId)) {
      // 剛改用雲端 Gemini（#773）：院內失敗的模組由醫師按重試，不以新模型自動重送。
      // 含同一批次已送出、失敗還沒發布的模組：之前以院內模型嘗試過的都算。
      const triedOnIntranet = (panel: Panel) =>
        tried.has(`${previousModelId.current}\u0000${panel.id}\u0000${panel.promptSig ?? panel.prompt ?? ""}`)
      for (const panel of panels) {
        if (!failedPanelIds.has(panel.id) && !triedOnIntranet(panel)) continue
        tried.add(attemptKey(panel))
        tried.add(retryKey(panel))
        last.set(panel.id, attemptKey(panel))
      }
    }
    previousModelId.current = modelId
    const mayRun = (panel: Panel) => {
      if ((count.get(panel.id) ?? 0) >= MAX_AUTO_ATTEMPTS_PER_PANEL) return false
      const key = attemptKey(panel)
      return !tried.has(key)
        || last.get(panel.id) !== key
        || (failedPanelIds.has(panel.id) && !tried.has(retryKey(panel)))
    }
    const alreadyRun = new Set(panels.filter((panel) => !mayRun(panel)).map((panel) => panel.id))
    const panelIds = selectAutoGeneratePanelIds({
      panels,
      modelId,
      autoRunPanels: alreadyRun,
      responses,
      failedPanelIds,
    })
    if (panelIds.length === 0) {
      return
    }

    const started = panels.filter((panel) => panelIds.includes(panel.id))
    const keys = started.flatMap((panel) => [attemptKey(panel), retryKey(panel)])
    keys.forEach((key) => tried.add(key))
    for (const panel of started) {
      last.set(panel.id, attemptKey(panel))
      count.set(panel.id, (count.get(panel.id) ?? 0) + 1)
    }

    // The generation hook keeps requests sequential internally, then publishes
    // every completed module in one atomic batch after all calls settle.
    const autoRun = async () => runPanels(panelIds, { automatic: true })

    autoRun().catch((error) => {
      const errorMessage = getUserErrorMessage(error)
      console.error("Failed to auto-run clinical insights:", errorMessage, error)
      // Forget exactly these attempts so they can be retried
      keys.forEach((key) => tried.delete(key))
    })
  }, [progressiveBlocked, canGenerate, scopeIdentity, context, modelId, panelStatus, panels, runPanels, responses, runScope, fallbackDecision])
}
