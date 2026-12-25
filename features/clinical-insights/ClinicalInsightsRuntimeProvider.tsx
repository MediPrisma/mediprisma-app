"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useClinicalAiInput } from "@/src/application/hooks/ai-generation/use-clinical-ai-input.hook"
import { useClinicalData } from "@/src/application/hooks/clinical-data/use-clinical-data-query.hook"
import { usePatient } from "@/src/application/hooks/patient/use-patient-query.hook"
import { useAudience } from "@/src/application/providers/audience.provider"
import { useAuth } from "@/src/application/providers/auth.provider"
import { useLanguage } from '@/src/application/providers/language.provider'
import { useAllApiKeys } from "@/src/application/stores/ai-config.store"
import { useEffectiveModel } from "@/src/application/stores/model-prefs.store"
import {
  useClinicalInsightsConfig,
  type InsightPanelConfig,
} from "@/src/application/providers/clinical-insights-config.provider"
import { hasChatProxy, hasClaudeProxy, hasGeminiProxy } from "@/src/shared/config/env.config"
import { getModelDefinition } from "@/src/shared/constants/ai-models.constants"
import {
  hasDirectModelAccess,
  modelContextLimit,
  modelDisplayLabel,
} from '@/src/shared/utils/model-access.utils'
import {
  isOpenAiCompatibleRuntimeReady,
  resolveOpenAiCompatibleProfile,
} from '@/src/shared/utils/openai-compatible.utils'
import {
  aiResultCacheKey,
  contentSignature,
  loadEncryptedCache,
  removeEncryptedCache,
  saveEncryptedCache,
} from "@/src/infrastructure/cache/encrypted-session-cache"
import { useInsightGeneration } from "./hooks/useInsightGeneration"
import { useInsightPanels } from "./hooks/useInsightPanels"
import { useInsightResponsesStore } from "./hooks/useInsightResponsesStore"
import { useAutoGenerate } from "./hooks/useAutoGenerate"
import type { PanelStatus, ResponseEntry } from "./types"
import {
  DEMO_CLINICAL_INSIGHT_GENERATION,
  getDemoClinicalInsightSnapshot,
} from "@/src/infrastructure/demo/demo-ai-snapshots"
import { useAiDataSource } from '@/src/application/hooks/ai-generation/ai-data-source'
import { BUNDLE_CHANGED_EVENT } from '@/src/shared/utils/reset-on-bundle-change'

const INSIGHTS_CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000
const INSIGHTS_PIPELINE_VERSION = "custom-summary-modules-v2"

interface CachedInsightEntry {
  entry: ResponseEntry
  promptSig: string
  /** Model-independent identity of the authorized clinical source. */
  inputSignature?: string
  /** Legacy v1 fields retained only for safe cache migration. */
  contextSig?: string
  modelId?: string
  pipelineVersion: string
}

interface ClinicalInsightsRuntimeValue {
  panels: InsightPanelConfig[]
  prompts: Record<string, string>
  model: string
  canGenerate: boolean
  hasData: boolean
  clinicalDataLoading: boolean
  clinicalDataError: unknown
  responses: Record<string, ResponseEntry>
  panelStatus: Record<string, PanelStatus>
  runPanel: (panelId: string, options?: { force?: boolean }) => Promise<void>
  stopPanel: (panelId: string) => void
  stopAll: () => void
  handlePromptChange: (panelId: string, value: string) => void
  handleResponseChange: (panelId: string, value: string) => void
  clearResponse: (panelId: string) => void
}

const ClinicalInsightsRuntimeContext = createContext<ClinicalInsightsRuntimeValue | null>(null)

function panelCacheKey(patientId: string, panelId: string): string {
  return aiResultCacheKey("insight-module-v1", `${patientId}:${panelId}`)
}

/**
 * Owns the custom-insight generation lifecycle exactly once. Both the legacy
 * workbench tab and Medical Summary are views over this runtime, so mounting
 * both cannot duplicate auto-runs or race their caches.
 */
export function ClinicalInsightsRuntimeProvider({ children, hiddenInFrame = false }: { children: ReactNode; hiddenInFrame?: boolean }) {
  const { panels } = useClinicalInsightsConfig()
  const { audience } = useAudience()
  const { locale } = useLanguage()
  const {
    apiKey: openAiKey,
    geminiKey,
    claudeKey,
    openAiCompatibleProfiles,
  } = useAllApiKeys()
  const { user, isAnonymous, loading: authLoading } = useAuth()
  const {
    isLoading: clinicalDataLoading,
    isFetching: clinicalDataFetching,
    error: clinicalDataError,
    hasBlockingQueryIssues,
  } = useClinicalData()
  const { patient } = usePatient()
  const patientId = patient?.id ?? ""
  const model = useEffectiveModel("insights")
  const openAiCompatible = resolveOpenAiCompatibleProfile(
    model,
    openAiCompatibleProfiles,
  )
  const contextLimit = modelContextLimit(model, openAiCompatible)
  const dataSource = useAiDataSource()
  // Manual custom panels need no generation input before this import's first
  // reveal. Once shown, keep their state and any ongoing generation alive.
  const [openedImport, setOpenedImport] = useState<string | null>(null)
  const importId = dataSource.importId ?? null
  const deferInput = hiddenInFrame && !!importId && openedImport !== importId
    && !panels.some(panel => panel.showInSummary && panel.autoGenerate)
  if (!deferInput && openedImport !== importId) setOpenedImport(importId)
  const fittedClinicalInput = useClinicalAiInput(contextLimit, 'insights', 1, { deferInput })
  const [hydratedCacheIdentity, setHydratedCacheIdentity] = useState<string | null>(null)
  const [bundleRevision, setBundleRevision] = useState(0)
  const previousResultScopeIdentity = useRef<string | null>(null)

  const { prompts, handlePromptChange } = useInsightPanels(panels)
  const context = fittedClinicalInput.clinicalContext
  const modelProvider = getModelDefinition(model)?.provider
  const hasModelProviderKey = hasDirectModelAccess(
    model,
    { openAiKey, geminiKey, claudeKey },
    openAiCompatible,
  )
  const hasModelProxy =
    modelProvider === 'gemini' ? hasGeminiProxy :
    modelProvider === 'claude' ? hasClaudeProxy :
    modelProvider === 'openai' ? hasChatProxy : false
  const canGenerate = modelProvider === 'custom'
    ? isOpenAiCompatibleRuntimeReady(openAiCompatible)
    : hasModelProviderKey || hasModelProxy
  const modelName = modelDisplayLabel(model, openAiCompatible)
  const autoRunScope = authLoading
    ? "auth-loading"
    : hasModelProviderKey
      ? "own-key"
      : user
        ? `user:${user.uid}`
        : isAnonymous
          ? "anonymous"
          : "no-session"
  const resetForPatient = useInsightResponsesStore((state) => state.resetForPatient)
  const setPanelStatus = useInsightResponsesStore((state) => state.setPanelStatus)

  const {
    runPanel,
    runPanels,
    stopPanel,
    stopAll,
    responses,
    panelStatus,
    setResponses,
  } = useInsightGeneration({
    panels,
    prompts,
    context,
    piiLiterals: fittedClinicalInput.piiLiterals,
    model,
    modelName,
    contextLimit,
    contextAdaptation: fittedClinicalInput.contextAdaptation,
    inputSignature: fittedClinicalInput.inputSignature,
  })

  // A new local Bundle is a new authorization and result scope even when it has
  // the same patient id and formatted clinical context as the previous import.
  // Clear custom-module state on the shared import signal so an old response
  // cannot suppress or masquerade as the newly authorized run.
  useEffect(() => {
    const resetForBundle = () => {
      stopAll()
      previousResultScopeIdentity.current = null
      setHydratedCacheIdentity(null)
      setResponses({})
      setPanelStatus({})
      setBundleRevision((revision) => revision + 1)
    }
    window.addEventListener(BUNDLE_CHANGED_EVENT, resetForBundle)
    return () => window.removeEventListener(BUNDLE_CHANGED_EVENT, resetForBundle)
  }, [setPanelStatus, setResponses, stopAll])

  const handleResponseChange = useCallback((panelId: string, value: string) => {
    setResponses((previous) => ({
      ...previous,
      [panelId]: {
        text: value,
        isEdited: true,
        metadata: value === "" ? null : (previous[panelId]?.metadata ?? null),
      },
    }))
  }, [setResponses])

  const clearResponse = useCallback((panelId: string) => {
    setResponses((previous) => ({
      ...previous,
      [panelId]: { text: "", isEdited: false, metadata: null },
    }))
    if (patientId) removeEncryptedCache(panelCacheKey(patientId, panelId))
  }, [patientId, setResponses])

  useEffect(() => {
    const owner = useInsightResponsesStore.getState().ownerPatientId
    if (patientId && owner && owner !== patientId) stopAll()
    resetForPatient(patientId)
  }, [patientId, resetForPatient, stopAll])

  const contextSig = useMemo(() => contentSignature(context), [context])
  const clinicalDataReady = !clinicalDataLoading
    && !clinicalDataFetching
    && !clinicalDataError
    && !hasBlockingQueryIssues
    && fittedClinicalInput.dataReady
  const resultScopeIdentity = patientId
    && context.trim()
    && clinicalDataReady
    && fittedClinicalInput.inputSignature
    ? `${bundleRevision}:${patientId}:${audience}:${fittedClinicalInput.inputSignature}:${INSIGHTS_PIPELINE_VERSION}`
    : ""

  // Only a genuine patient/source/audience change invalidates visible results.
  // The model picker controls the NEXT run; it must never erase the artifact
  // currently on screen. Prompt-only changes are handled per card below.
  useEffect(() => {
    if (!resultScopeIdentity) return
    const previous = previousResultScopeIdentity.current
    previousResultScopeIdentity.current = resultScopeIdentity
    if (!previous || previous === resultScopeIdentity) return
    stopAll()
    setResponses({})
    setPanelStatus({})
  }, [resultScopeIdentity, setPanelStatus, setResponses, stopAll])

  const promptSig = useCallback((panelId: string) => {
    const panel = panels.find((item) => item.id === panelId)
    const prompt = prompts[panelId] ?? panel?.prompt ?? ""
    return contentSignature(JSON.stringify({
      prompt,
      outputFormat: panel?.outputFormat ?? "markdown",
      languagePolicy: panel?.languagePolicy ?? "interface-language",
    }))
  }, [panels, prompts])

  const panelPromptIdentity = useMemo(
    () => JSON.stringify(panels.map((panel) => ({ id: panel.id, promptSig: promptSig(panel.id) }))),
    [panels, promptSig],
  )
  const cacheIdentity = resultScopeIdentity ? `${resultScopeIdentity}:${panelPromptIdentity}` : ""
  // Hydrate every card independently. A cached result owns its generation
  // model in metadata; the CURRENT picker model is deliberately irrelevant.
  useEffect(() => {
    const descriptors = JSON.parse(panelPromptIdentity) as Array<{ id: string; promptSig: string }>
    if (
      !resultScopeIdentity
      || descriptors.length === 0
      || hydratedCacheIdentity === cacheIdentity
    ) return
    let cancelled = false
    void Promise.all(descriptors.map(async (panel) => {
      const cached = await loadEncryptedCache<CachedInsightEntry>(
        panelCacheKey(patientId, panel.id),
        INSIGHTS_CACHE_MAX_AGE_MS,
      )
      const demo = getDemoClinicalInsightSnapshot(patientId, audience, locale, panel.id)
      const demoPromptSig = demo ? contentSignature(JSON.stringify({
        prompt: demo.prompt,
        outputFormat: "markdown",
        languagePolicy: "interface-language",
      })) : null
      const matchingDemo = demo && demoPromptSig === panel.promptSig
        ? demo
        : undefined
      const bundledDemoEntry = matchingDemo
        ? {
            text: matchingDemo.text,
            isEdited: false,
            metadata: {
              ...DEMO_CLINICAL_INSIGHT_GENERATION,
              outputFormat: "markdown" as const,
              languagePolicy: "interface-language" as const,
            },
          }
        : undefined
      if (!cached) {
        // The demo bundle is frozen and its bundled insight snapshots are
        // audited constants. Restore them regardless of a model preference
        // retained from the user's own data; otherwise the hidden custom-
        // insight runtime can silently start cloud AI while the standard demo
        // summary is loading. A deliberate regenerate still uses `model`.
        if (bundledDemoEntry) {
          return [panel.id, bundledDemoEntry] as const
        }
        return null
      }
      // The demo source is frozen. Preserve a manually regenerated cached
      // result across picker changes, and upgrade old bundled entries whose
      // provenance was previously saved as null.
      if (
        matchingDemo
        && cached.promptSig === panel.promptSig
        && cached.pipelineVersion === INSIGHTS_PIPELINE_VERSION
      ) {
        return [panel.id, {
          ...cached.entry,
          metadata: cached.entry.metadata ?? { ...DEMO_CLINICAL_INSIGHT_GENERATION },
        }] as const
      }
      const sourceMatches = cached.inputSignature
        ? cached.inputSignature === fittedClinicalInput.inputSignature
        : cached.contextSig === contextSig
      if (
        cached.promptSig !== panel.promptSig ||
        !sourceMatches ||
        cached.pipelineVersion !== INSIGHTS_PIPELINE_VERSION
      ) {
        // Locale changes intentionally replace bundled default prompts. The
        // cache key is panel-scoped, so a valid zh-TW demo entry can still be
        // present while the English panel hydrates (and vice versa). Fall back
        // to the locale-matched bundled snapshot instead of rendering blank.
        return bundledDemoEntry ? [panel.id, bundledDemoEntry] as const : null
      }
      return [panel.id, cached.entry] as const
    })).then((entries) => {
      if (cancelled) return
      const restored = Object.fromEntries(entries.filter((entry): entry is readonly [string, ResponseEntry] => entry !== null))
      setResponses(restored)
      setHydratedCacheIdentity(cacheIdentity)
    })

    return () => { cancelled = true }
  }, [audience, cacheIdentity, contextSig, fittedClinicalInput.inputSignature, hydratedCacheIdentity, locale, panelPromptIdentity, patientId, resultScopeIdentity, setResponses])

  // Persist each completed card separately; one slow or failed module never
  // blocks another module from becoming reusable on refresh.
  useEffect(() => {
    if (!resultScopeIdentity || hydratedCacheIdentity !== cacheIdentity) return
    for (const panel of panels) {
      if (panelStatus[panel.id]?.isLoading) continue
      const entry = responses[panel.id]
      const key = panelCacheKey(patientId, panel.id)
      if (!entry?.text?.trim() || panelStatus[panel.id]?.error) {
        removeEncryptedCache(key)
        continue
      }
      const cached: CachedInsightEntry = {
        entry,
        promptSig: promptSig(panel.id),
        inputSignature: fittedClinicalInput.inputSignature,
        pipelineVersion: INSIGHTS_PIPELINE_VERSION,
      }
      void saveEncryptedCache(key, cached)
    }
  }, [cacheIdentity, fittedClinicalInput.inputSignature, hydratedCacheIdentity, panelStatus, panels, patientId, promptSig, responses, resultScopeIdentity])

  const autoGeneratePanels = useMemo(
    () => panels.map((panel) => ({ ...panel, promptSig: promptSig(panel.id) })),
    [panels, promptSig],
  )
  useAutoGenerate({
    panels: autoGeneratePanels,
    canGenerate: canGenerate
      && clinicalDataReady
      && !authLoading
      && hydratedCacheIdentity === cacheIdentity,
    context,
    scopeIdentity: resultScopeIdentity,
    modelId: model,
    runPanels,
    responses,
    panelStatus,
    runScope: `${autoRunScope}:${dataSource.source}:${dataSource.importId ?? 'none'}:${bundleRevision}`,
  })

  const hasData = clinicalDataReady && context.trim().length > 0 && hydratedCacheIdentity === cacheIdentity

  const value = useMemo<ClinicalInsightsRuntimeValue>(() => ({
    panels,
    prompts,
    model,
    canGenerate,
    hasData,
    clinicalDataLoading: clinicalDataLoading || clinicalDataFetching,
    clinicalDataError,
    responses,
    panelStatus,
    runPanel,
    stopPanel,
    stopAll,
    handlePromptChange,
    handleResponseChange,
    clearResponse,
  }), [
    panels,
    prompts,
    model,
    canGenerate,
    hasData,
    clinicalDataLoading,
    clinicalDataFetching,
    clinicalDataError,
    responses,
    panelStatus,
    runPanel,
    stopPanel,
    stopAll,
    handlePromptChange,
    handleResponseChange,
    clearResponse,
  ])

  return (
    <ClinicalInsightsRuntimeContext.Provider value={value}>
      {children}
    </ClinicalInsightsRuntimeContext.Provider>
  )
}

export function useClinicalInsightsRuntime() {
  const context = useContext(ClinicalInsightsRuntimeContext)
  if (!context) throw new Error("useClinicalInsightsRuntime must be used within ClinicalInsightsRuntimeProvider")
  return context
}
