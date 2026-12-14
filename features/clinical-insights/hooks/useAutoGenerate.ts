// Custom Hook: Auto-generate Insights
import { useEffect, useRef } from 'react'
import { getUserErrorMessage } from '@/src/core/errors'
import { isAutoRunEligibleModel } from '@/src/shared/constants/ai-models.constants'
import { MAX_AUTO_INSIGHT_MODULES } from '@/src/shared/constants/clinical-insights.constants'
import { isProgressiveAutoSummaryBlocked, useProgressiveImportStore } from '@/src/application/stores/progressive-import.store'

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
  // Every automatic attempt made in the current source scope, keyed by
  // model + panel + that panel's own template. A set of all attempts (not just
  // the last identity) is what stops A→B→A flips from re-running the same
  // panel: an attempt once made in this scope is never repeated automatically.
  const attempts = useRef<{ scope: string; keys: Set<string> }>({ scope: "", keys: new Set() })
  const progressiveBlocked = useProgressiveImportStore(() => isProgressiveAutoSummaryBlocked())

  // Auto-run panels with autoGenerate enabled when conditions are met
  useEffect(() => {
    if (progressiveBlocked || !canGenerate || !scopeIdentity || !context.trim() || panels.length === 0) {
      return
    }

    if (attempts.current.scope !== scopeIdentity) {
      attempts.current = { scope: scopeIdentity, keys: new Set() }
    }
    const tried = attempts.current.keys
    const attemptKey = (panel: Panel) =>
      `${modelId}\u0000${panel.id}\u0000${panel.promptSig ?? panel.prompt ?? ""}`
    // A failed panel may retry once per access scope (sign-in, own key), so a
    // scope that flips back and forth still cannot loop.
    const retryKey = (panel: Panel) => `${attemptKey(panel)}\u0000${runScope}`
    const failedPanelIds = new Set(
      panels.filter((panel) => panelStatus?.[panel.id]?.error).map((panel) => panel.id),
    )
    const alreadyRun = new Set(
      panels
        .filter((panel) => tried.has(attemptKey(panel))
          && (!failedPanelIds.has(panel.id) || tried.has(retryKey(panel))))
        .map((panel) => panel.id),
    )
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

    const keys = panels
      .filter((panel) => panelIds.includes(panel.id))
      .flatMap((panel) => [attemptKey(panel), retryKey(panel)])
    keys.forEach((key) => tried.add(key))

    // The generation hook keeps requests sequential internally, then publishes
    // every completed module in one atomic batch after all calls settle.
    const autoRun = async () => runPanels(panelIds, { automatic: true })

    autoRun().catch((error) => {
      const errorMessage = getUserErrorMessage(error)
      console.error("Failed to auto-run clinical insights:", errorMessage, error)
      // Forget exactly these attempts so they can be retried
      keys.forEach((key) => tried.delete(key))
    })
  }, [progressiveBlocked, canGenerate, scopeIdentity, context, modelId, panelStatus, panels, runPanels, responses, runScope])
}
