'use client'

import { diagnosticUuid, redactDiagnosticText, type SummaryDiagnosticContext } from '@/src/shared/utils/summary-diagnostics'
import type { SummaryAttempt, AiReport } from '@/src/shared/contracts/collector-event'
/**
 * Unified AI Hook
 * Provides a consistent interface for AI operations across all features
 * Following Single Responsibility Principle
 */

import type { AiModelExecution } from '@/src/core/entities/ai-model-execution.entity'
import { createModelExecution, modelExecutionLabel } from '@/src/shared/utils/ai-model-execution'
import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import { useAiConfigStore } from '@/src/application/stores/ai-config.store'
import {
  captureAiRuntimeConfig,
  createAiStreamOrchestrator,
  createQueryAiUseCase,
} from '@/src/application/composition.ai'
import { getUserErrorMessage } from '@/src/core/errors'
import {
  DEFAULT_MODEL_ID,
  isCustomOpenAiModelId,
} from '@/src/shared/constants/ai-models.constants'
import type { AiMessage } from '@/src/core/entities/ai.entity'
import { apiKeyForModel } from '@/src/shared/utils/model-access.utils'
import {
  isOpenAiCompatibleRuntimeReady,
  resolveOpenAiCompatibleProfile,
} from '@/src/shared/utils/openai-compatible.utils'
import type { OpenAiCompatibleProfile } from '@/src/shared/types/openai-compatible.types'
import {
  useAiExecutionDiagnosticsStore,
  type AiExecutionStatus,
} from '@/src/application/stores/ai-execution-diagnostics.store'

import {
  hospitalModelFailure,
  hospitalModelFallbackFor,
  hospitalModelKnownUnavailable,
  markHospitalModelUnavailable,
} from './hospital-model-fallback'
import { beginCollectorObservation, collectorFeature, collectorError, collectorHttpStatus, collectorGatewayFailure, collectorFinishReason, type CollectorContext, type CollectorAbortReason } from '@/src/application/telemetry/collector'

interface UseUnifiedAiOptions {
  defaultModel?: string
  onSuccess?: (text: string) => void
  onError?: (error: string) => void
}

interface QueryOptions {
  summaryDiagnostics?: SummaryDiagnosticContext
  requestedModelId?: string
  onModelExecution?: (execution: AiModelExecution) => void
  modelId?: string
  temperature?: number
  maxTokens?: number
  /** Only callers that visibly mark partial text should enable this. */
  allowTruncatedOutput?: boolean
  onOutputTruncated?: (truncated: boolean) => void
  reasoningEffort?: 'low' | 'medium' | 'high'
  textVerbosity?: 'low' | 'medium' | 'high'
  /** Ask a user-configured (CUSTOM) endpoint to skip hidden reasoning for this
   *  request. Frontier providers ignore it. Used by the 醫療摘要 fast lane,
   *  where the measured cost of the first section is the model's thinking. */
  hiddenReasoning?: 'off'
  /** Claude only: let this one request think, at this effort, when the model's default is off. */
  claudeThinkingEffort?: 'low' | 'medium' | 'high'
  responseFormat?: 'json'
  /** Optional owner identity for cancelling one structured generation slot
   * without aborting background work from another patient/input scope. */
  operationKey?: string
  /** Human-readable owner included in the downloaded diagnostics bundle. */
  diagnosticFeature?: string
  /** Only aggregate measurements; never pass diagnostics records or operationKey. */
  collectorContext?: CollectorContext
}

interface StreamOptions extends QueryOptions {
  onChunk?: (chunk: string) => void
  onComplete?: (fullText: string) => void
  /** Optional caller-owned signal for aborting only this transport attempt.
   * Operation-level stop() remains responsible for cancelling the full job. */
  signal?: AbortSignal
  /** Structured generators must not parse or persist a partial response after
   * an explicit user stop. Other callers keep the historical partial-text
   * behaviour by leaving this false. */
  throwOnAbort?: boolean
}

interface ActiveAiRequest {
  operationKey?: string
  modelId: string
  /** Object identity is intentional: every saved edit creates a replacement
   * profile, so an in-flight request can be aborted without retaining or
   * serialising a second copy of its API key. */
  openAiCompatible: OpenAiCompatibleProfile | null
}

/** One transport attempt of a request. */
interface TransportAttempt {
  /** The request may still fall back: its failure stays out of the hook's error state. */
  quiet?: boolean
  /** The SDK must not retry: a fallback is waiting. */
  noRetries?: boolean
  /** A hospital-model fallback: only the intranet Luna, never a cloud route. */
  intranetOnly?: boolean
  /** The hospital model this fallback replaces, as the clinician knows it. */
  fallbackFrom?: string
}

const withFallbackFrom = (execution: AiModelExecution, attempt: TransportAttempt): AiModelExecution =>
  attempt.fallbackFrom ? { ...execution, fallbackFrom: attempt.fallbackFrom } : execution

const isAbort = (error: unknown) => error instanceof Error && error.name === 'AbortError'

function diagnosticPrompt(messages: AiMessage[]): string {
  return messages
    .map((message) => `[${message.role}]\n${message.content}`)
    .join('\n\n')
}

/**
 * Unified AI Hook
 * Consolidates AI query and streaming functionality
 */
export function useUnifiedAi(options: UseUnifiedAiOptions = {}) {
  // Callers with a model preference pass modelId explicitly (chat/insights/
  // summary/safety); the rest (e.g. IPS problem inference) land on the free
  // default. The former global picked-model no longer exists.
  const defaultModel = DEFAULT_MODEL_ID
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A keyed Map, not a single ref: one hook instance can have requests from
  // several model/input slots in flight. stop(key) aborts only that owner;
  // stop() without a key remains the global teardown used on Bundle changes.
  const abortControllersRef = useRef<Map<AbortController, ActiveAiRequest>>(new Map())
  // Why each request was cancelled, for the usage record only. The first reason given wins; a request
  // cancelled without one is reported as 'unknown'.
  const abortReasonsRef = useRef(new WeakMap<AbortController, CollectorAbortReason>())
  const abortWith = useCallback((controller: AbortController, reason?: CollectorAbortReason) => {
    if (reason && !abortReasonsRef.current.has(controller)) abortReasonsRef.current.set(controller, reason)
    controller.abort()
  }, [])
  const abortReasonOf = (controller: AbortController, outcome: string): CollectorAbortReason | undefined =>
    outcome === 'timeout' ? 'timeout' : outcome === 'aborted' ? abortReasonsRef.current.get(controller) ?? 'unknown' : undefined

  // Cache stream orchestrator instance
  const streamOrchestrator = useMemo(
    () => createAiStreamOrchestrator(),
    []
  )

  // A saved edit replaces the profile object in the store. Abort every request
  // that still owns the previous object, including requests kept alive while a
  // different Settings screen is open. Deleted and disabled profiles also fail
  // this check. This prevents a stale endpoint/key snapshot from continuing to
  // receive clinical data after the user changes that connection.
  useEffect(() => {
    const abortControllers = abortControllersRef.current
    const unsubscribe = useAiConfigStore.subscribe((state, previousState) => {
      if (state.openAiCompatibleProfiles === previousState.openAiCompatibleProfiles) return
      for (const [controller, request] of abortControllers) {
        if (!isCustomOpenAiModelId(request.modelId)) continue
        const liveProfile = resolveOpenAiCompatibleProfile(
          request.modelId,
          state.openAiCompatibleProfiles,
        )
        if (
          liveProfile !== request.openAiCompatible ||
          !isOpenAiCompatibleRuntimeReady(liveProfile)
        ) {
          controller.abort()
        }
      }
    })

    return () => {
      unsubscribe()
      for (const controller of abortControllers.keys()) abortWith(controller, 'navigation')
      abortControllers.clear()
    }
  }, [abortWith])

  /**
   * Query AI (non-streaming)
   */
  const queryOnce = useCallback(
    async (messages: AiMessage[], queryOptions?: QueryOptions, attempt: TransportAttempt = {}): Promise<string> => {
      setIsLoading(true)
      setError(null)
      const modelId = queryOptions?.modelId || options.defaultModel || defaultModel
      const liveConfig = captureAiRuntimeConfig()
      const openAiCompatible = resolveOpenAiCompatibleProfile(
        modelId,
        liveConfig.openAiCompatibleProfiles,
      )
      const abortController = new AbortController()
      abortControllersRef.current.set(abortController, {
        operationKey: queryOptions?.operationKey,
        modelId,
        openAiCompatible,
      })
      const timestamp = new Date().toISOString()
      let modelExecution = withFallbackFrom(createModelExecution(queryOptions?.requestedModelId ?? modelId, modelId, openAiCompatible?.modelId), attempt)
      let outputData = ''
      const collector = beginCollectorObservation({
        ...queryOptions?.collectorContext, feature: collectorFeature(queryOptions?.diagnosticFeature),
        modelId, sampleKind: 'request', mode: 'query',
      })
      const record = (status: AiExecutionStatus, errorMessage: string | null = null) => {
        useAiExecutionDiagnosticsStore.getState().addRecord({
          version: 1,
          id: `${timestamp}:${Math.random().toString(36).slice(2, 10)}`,
          feature: queryOptions?.diagnosticFeature || 'ai',
          operationKey: queryOptions?.operationKey ?? null,
          transport: 'query',
          modelName: modelExecutionLabel(modelExecution),
          modelId: modelExecution.actualModelId ?? 'unreported',
          modelExecution,
          timestamp,
          prompt: diagnosticPrompt(messages),
          inputData: {
            messages,
            temperature: queryOptions?.temperature ?? null,
            maxTokens: queryOptions?.maxTokens ?? null,
            responseFormat: queryOptions?.responseFormat ?? null,
          },
          outputData,
          hasError: status === 'error',
          errorMessage,
          status,
        })
      }

      try {
        const queryUseCase = createQueryAiUseCase(liveConfig)
        const result = await queryUseCase.execute({
          messages,
          modelId,
          temperature: queryOptions?.temperature,
          maxTokens: queryOptions?.maxTokens,
          allowTruncatedOutput: queryOptions?.allowTruncatedOutput,
          reasoningEffort: queryOptions?.reasoningEffort,
          hiddenReasoning: queryOptions?.hiddenReasoning,
          responseFormat: queryOptions?.responseFormat,
          signal: abortController.signal,
          intranetOnly: attempt.intranetOnly,
        })

        modelExecution = result.metadata.modelExecution
          ? { ...modelExecution, ...result.metadata.modelExecution, requestedModelId: queryOptions?.requestedModelId ?? modelId }
          : modelExecution
        queryOptions?.onModelExecution?.(modelExecution)
        queryOptions?.onOutputTruncated?.(result.metadata.outputTruncated === true)
        outputData = result.text
        collector.finish({ outcome: 'ok', phase: 'request', responseComplete: result.metadata.outputTruncated !== true, usage: result.metadata.usage,
          modelId: modelExecution.actualModelId ?? modelId,
          modelSource: modelExecution.actualModelId ? 'reported' : 'configured' })
        record('completed')
        options.onSuccess?.(outputData)
        return outputData
      } catch (err) {
        collector.finish({ outcome: collectorError(err), phase: 'request', responseComplete: false, httpStatus: collectorHttpStatus(err), gateway: collectorGatewayFailure(err, modelId),
          abortReason: abortReasonOf(abortController, collectorError(err)) })
        if (err instanceof Error && err.name === 'AbortError') {
          record('aborted', err.message)
          throw err
        }
        const errorMessage = getUserErrorMessage(err)
        record('error', errorMessage)
        if (!attempt.quiet) {
          setError(errorMessage)
          options.onError?.(errorMessage)
        }
        throw err
      } finally {
        abortControllersRef.current.delete(abortController)
        setIsLoading(abortControllersRef.current.size > 0)
      }
    },
    [defaultModel, options]
  )

  /**
   * Stream AI response
   */
  const streamOnce = useCallback(
    async (messages: AiMessage[], streamOptions?: StreamOptions, attempt: TransportAttempt = {}): Promise<string> => {
      setIsLoading(true)
      setError(null)
      const modelId = streamOptions?.modelId || options.defaultModel || defaultModel
      const liveConfig = captureAiRuntimeConfig()
      const openAiCompatible = resolveOpenAiCompatibleProfile(
        modelId,
        liveConfig.openAiCompatibleProfiles,
      )
      const abortController = new AbortController()
      const onAttemptAbort = () => abortController.abort(streamOptions?.signal?.reason)
      if (streamOptions?.signal?.aborted) abortController.abort(streamOptions.signal.reason)
      else streamOptions?.signal?.addEventListener('abort', onAttemptAbort, { once: true })
      abortControllersRef.current.set(abortController, {
        operationKey: streamOptions?.operationKey,
        modelId,
        openAiCompatible,
      })
      const apiKey = apiKeyForModel(
        modelId,
        {
          openAiKey: liveConfig.openAiApiKey,
          geminiKey: liveConfig.geminiApiKey,
          claudeKey: liveConfig.claudeApiKey,
        },
        openAiCompatible,
      )

      let modelExecution = withFallbackFrom(createModelExecution(streamOptions?.requestedModelId ?? modelId, modelId, openAiCompatible?.modelId), attempt)
      let fullText = ''
      let reportedUsage: { inputTokens?: number; outputTokens?: number } | undefined
      let finishReason: string | undefined
      const collector = beginCollectorObservation({
        ...streamOptions?.collectorContext, feature: collectorFeature(streamOptions?.diagnosticFeature),
        modelId, sampleKind: 'request', mode: 'stream',
      })
      const timestamp = new Date().toISOString()
      const diagnosticNow = () => { try { return performance.now() } catch { return Date.now() } }
      const diagnosticStart = streamOptions?.summaryDiagnostics ? diagnosticNow() : 0
      const requestId = streamOptions?.summaryDiagnostics ? diagnosticUuid() : ''
      let lastChunkMs: number | null = null
      let measured: SummaryAttempt | undefined
      const technical = (): SummaryAttempt | undefined => {
        if (measured) return measured
        const context = streamOptions?.summaryDiagnostics
        if (!context) return undefined
        let parseState: SummaryAttempt['parse_state'] = fullText ? 'unknown' : 'empty'
        try { if (fullText) parseState = context.inspect(fullText) } catch { parseState = 'unknown' }
        return measured = { run_id: context.runId, request_id: requestId, attempt: context.attempt,
          lane: context.lane, output_chars: fullText.length, last_chunk_ms: lastChunkMs, parse_state: parseState }
      }
      const abortOutcome = () => abortController.signal.reason instanceof Error &&
        abortController.signal.reason.name === 'MedicalSummaryCardProgressTimeoutError' ? 'timeout' as const : 'aborted' as const
      let recorded = false
      const record = (status: AiExecutionStatus, errorMessage: string | null = null, outcome: AiReport['executions'][number]['outcome'] = status === 'completed' ? null : status === 'aborted' ? abortOutcome() : 'error') => {
        if (recorded) return
        recorded = true
        useAiExecutionDiagnosticsStore.getState().addRecord({
          version: 1,
          id: `${timestamp}:${Math.random().toString(36).slice(2, 10)}`,
          feature: streamOptions?.diagnosticFeature || 'ai',
          operationKey: streamOptions?.operationKey ?? null,
          transport: 'stream',
          modelName: modelExecutionLabel(modelExecution),
          modelId: modelExecution.actualModelId ?? 'unreported',
          modelExecution,
          timestamp,
          technical: technical(),
          outcome: streamOptions?.summaryDiagnostics ? outcome : undefined,
          prompt: redactDiagnosticText(diagnosticPrompt(messages), apiKey),
          inputData: {
            messages: messages.map(m => ({ ...m, content: redactDiagnosticText(m.content, apiKey) })),
            temperature: streamOptions?.temperature ?? null,
            maxTokens: streamOptions?.maxTokens ?? null,
            responseFormat: streamOptions?.responseFormat ?? null,
          },
          outputData: redactDiagnosticText(fullText, apiKey),
          hasError: status === 'error',
          errorMessage: errorMessage ? redactDiagnosticText(errorMessage, apiKey) : null,
          status,
        })
      }

      try {
        // A custom model id must resolve to the exact enabled profile at the
        // instant the request starts. Never let the adapter infer a different
        // endpoint or cloud fallback from a deleted/stale selection.
        if (
          isCustomOpenAiModelId(modelId) &&
          !isOpenAiCompatibleRuntimeReady(openAiCompatible)
        ) {
          throw new Error('OpenAI-compatible endpoint is not configured')
        }
        await streamOrchestrator.stream({
          messages,
          model: modelId,
          apiKey,
          openAiCompatible,
          signal: abortController.signal,
          temperature: streamOptions?.temperature,
          maxTokens: streamOptions?.maxTokens,
          reasoningEffort: streamOptions?.reasoningEffort,
          textVerbosity: streamOptions?.textVerbosity,
          hiddenReasoning: streamOptions?.hiddenReasoning,
          claudeThinkingEffort: streamOptions?.claudeThinkingEffort,
          responseFormat: streamOptions?.responseFormat,
          requestedModelId: streamOptions?.requestedModelId,
          intranetOnly: attempt.intranetOnly,
          maxRetries: attempt.noRetries ? 0 : undefined,
          onModelExecution: (execution) => {
            modelExecution = withFallbackFrom({ ...modelExecution, ...execution }, attempt)
            streamOptions?.onModelExecution?.(modelExecution)
          },
          onUsage: (usage) => { reportedUsage = usage },
          onFinishReason: (reason) => { finishReason = reason },
          onChunk: (chunk: string) => {
            if (chunk.length > 0) collector.firstChunk()
            if (chunk.length > fullText.length) lastChunkMs = Math.max(0, Math.round(diagnosticNow() - diagnosticStart))
            fullText = chunk
            streamOptions?.onChunk?.(chunk)
          },
        })

        // Some streaming adapters resolve normally after forwarding an abort
        // instead of rejecting. Structured callers still need a hard stop so
        // they neither parse buffered text nor launch their parse-retry pass.
        if (abortController.signal.aborted) {
          collector.finish({ summaryAttempt: technical(), outcome: abortOutcome(), phase: 'stream', responseComplete: false, abortReason: abortReasonOf(abortController, abortOutcome()) })
          record('aborted', 'The operation was aborted')
          if (streamOptions?.throwOnAbort) {
            const abortError = new Error('The operation was aborted')
            abortError.name = 'AbortError'
            throw abortError
          }
          return fullText
        }

        streamOptions?.onComplete?.(fullText)
        const parseFailed = ['invalid', 'incomplete', 'empty'].includes(technical()?.parse_state ?? '')
        collector.finish({ summaryAttempt: technical(), outcome: parseFailed ? 'parse_failed' : 'ok', phase: parseFailed ? 'parse' : 'stream', responseComplete: true, usage: reportedUsage, finishReason: collectorFinishReason(finishReason),
          modelId: modelExecution.actualModelId ?? modelId,
          modelSource: modelExecution.actualModelId ? 'reported' : 'configured' })
        record(parseFailed ? 'error' : 'completed', null, parseFailed ? 'parse_failed' : null)
        options.onSuccess?.(fullText)
        return fullText
      } catch (err) {
        const classified = collectorError(err)
        const failure = classified === 'ok' ? 'error' : classified
        // The final outcome decides the reason: the adapter's own idle watchdog times out without aborting this signal.
        const outcome = abortController.signal.aborted ? abortOutcome() : failure
        collector.finish({ summaryAttempt: technical(), outcome, phase: 'stream', responseComplete: false,
          httpStatus: collectorHttpStatus(err), gateway: collectorGatewayFailure(err, modelId),
          abortReason: abortReasonOf(abortController, outcome) })
        if (abortController.signal.aborted) {
          const abortReason = abortController.signal.reason
          record(
            'aborted',
            abortReason instanceof Error
              ? abortReason.message
              : err instanceof Error
                ? err.message
                : 'The operation was aborted',
          )
          if (streamOptions?.throwOnAbort) {
            if (err instanceof Error && err.name === 'AbortError') throw err
            const abortError = new Error('The operation was aborted')
            abortError.name = 'AbortError'
            throw abortError
          }
          return fullText
        }
        if (err instanceof Error && err.name === 'AbortError') {
          record('aborted', err.message)
          if (streamOptions?.throwOnAbort) throw err
          return fullText
        }

        const errorMessage = getUserErrorMessage(err)
        record('error', errorMessage, failure)
        if (!attempt.quiet) {
          setError(errorMessage)
          options.onError?.(errorMessage)
        }
        throw err
      } finally {
        streamOptions?.signal?.removeEventListener('abort', onAttemptAbort)
        abortControllersRef.current.delete(abortController)
        setIsLoading(abortControllersRef.current.size > 0)
      }
    },
    [streamOrchestrator, defaultModel, options]
  )

  /** Runs a request, and when a 北榮 hospital model fails before answering,
   *  sends it once more to the intranet Luna (issue #755). Only the final
   *  failure reaches the hook's error state. */
  const withHospitalFallback = useCallback(
    async <T extends QueryOptions>(
      run: (options: T | undefined, attempt: TransportAttempt) => Promise<string>,
      requestOptions: T | undefined,
      answered: () => boolean = () => false,
      stopped: () => boolean = () => false,
    ): Promise<string> => {
      const modelId = requestOptions?.modelId || options.defaultModel || defaultModel
      const fallback = hospitalModelFallbackFor(modelId)
      if (!fallback) return run(requestOptions, {})
      const fallbackFrom = resolveOpenAiCompatibleProfile(modelId, captureAiRuntimeConfig().openAiCompatibleProfiles)?.modelId ?? modelId
      const viaFallback = () => run(
        { ...requestOptions, modelId: fallback, requestedModelId: requestOptions?.requestedModelId ?? modelId } as T,
        { intranetOnly: true, fallbackFrom },
      )
      if (hospitalModelKnownUnavailable(modelId)) return viaFallback()
      try {
        return await run(requestOptions, { quiet: true, noRetries: true })
      } catch (err) {
        const failure = answered() || stopped() ? null : hospitalModelFailure(err)
        if (!failure) {
          if (!isAbort(err)) {
            const message = getUserErrorMessage(err)
            setError(message)
            options.onError?.(message)
          }
          throw err
        }
        if (failure === 'unavailable') markHospitalModelUnavailable(modelId)
        return viaFallback()
      }
    },
    [defaultModel, options],
  )

  const query = useCallback(
    (messages: AiMessage[], queryOptions?: QueryOptions) =>
      withHospitalFallback((opts, attempt) => queryOnce(messages, opts, attempt), queryOptions),
    [queryOnce, withHospitalFallback],
  )

  const stream = useCallback(
    (messages: AiMessage[], streamOptions?: StreamOptions) => {
      // Text already shown to the clinician is never replaced by another model's.
      let answered = false
      const tracked = (opts: StreamOptions | undefined): StreamOptions => ({
        ...opts,
        onChunk: (chunk: string) => {
          if (chunk.length > 0) answered = true
          opts?.onChunk?.(chunk)
        },
      })
      return withHospitalFallback(
        (opts, attempt) => streamOnce(messages, tracked(opts), attempt),
        streamOptions,
        () => answered,
        () => streamOptions?.signal?.aborted === true,
      )
    },
    [streamOnce, withHospitalFallback],
  )

  /** Stop one owned operation, or every in-flight request when no key is given. `reason` only labels the
   *  cancellation in the usage record. */
  const stop = useCallback((operationKey?: string, reason?: CollectorAbortReason) => {
    let stoppedAny = false
    for (const [controller, request] of abortControllersRef.current) {
      if (operationKey !== undefined && request.operationKey !== operationKey) continue
      abortWith(controller, reason)
      abortControllersRef.current.delete(controller)
      stoppedAny = true
    }
    if (stoppedAny) setIsLoading(abortControllersRef.current.size > 0)
  }, [abortWith])

  /**
   * Clear error
   */
  const clearError = useCallback(() => {
    setError(null)
  }, [])

  return {
    query,
    stream,
    stop,
    isLoading,
    error,
    clearError,
  }
}
