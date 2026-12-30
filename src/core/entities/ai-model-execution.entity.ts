/** Per-result provenance. A selected/routed model is not proof of execution. */
export interface AiModelExecution {
  requestedModelId: string
  routedModelId: string
  actualModelId: string | null
  /** Includes every confirmed model in a multi-step response, in call order. */
  actualModelIds: string[]
  /** A completed provider call omitted its identity; later calls cannot clear it. */
  hasUnreportedSteps?: boolean
  /** Immutable custom endpoint model name captured before sending the request. */
  customModelId?: string
  /** The hospital model that failed, when this result came from its automatic
   *  fallback (GPT-6 Luna through the hospital gateway to Azure). */
  fallbackFrom?: string
  /** Merged content where only some parts came from that fallback. */
  fallbackPartial?: boolean
}
