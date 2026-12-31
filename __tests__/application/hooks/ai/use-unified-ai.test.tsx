import { buildSummaryReport } from '@/src/shared/utils/summary-diagnostics'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useUnifiedAi } from '@/src/application/hooks/ai/use-unified-ai.hook'
import { CUSTOM_OPENAI_MODEL_ID } from '@/src/shared/constants/ai-models.constants'
import type { OpenAiCompatibleProfile } from '@/src/shared/types/openai-compatible.types'
import { useAiExecutionDiagnosticsStore } from '@/src/application/stores/ai-execution-diagnostics.store'
import { createModelExecution, reportModelExecution } from '@/src/shared/utils/ai-model-execution'
import { cancelCollectorRequests } from '@/src/application/telemetry/collector'
import { mockCollectorPermission } from '../../../helpers/collector-permissions'

const mockStream = jest.fn()
const mockQuery = jest.fn()

interface MockAiConfigState {
  apiKey: string | null
  geminiKey: string | null
  claudeKey: string | null
  openAiCompatibleProfiles: OpenAiCompatibleProfile[]
}

const mockStoreListeners = new Set<(
  state: MockAiConfigState,
  previousState: MockAiConfigState,
) => void>()
let mockAiConfigState: MockAiConfigState = {
  apiKey: 'openai-key',
  geminiKey: '',
  claudeKey: '',
  openAiCompatibleProfiles: [],
}

function setMockAiConfigState(next: Partial<MockAiConfigState>) {
  const previousState = mockAiConfigState
  mockAiConfigState = { ...mockAiConfigState, ...next }
  for (const listener of mockStoreListeners) listener(mockAiConfigState, previousState)
}

jest.mock('@/src/infrastructure/telemetry/collector-auth', () => ({
  captureCollectorAuth: async () => ({ getToken: async () => 'synthetic-firebase-token' }),
}))

jest.mock('@/src/application/stores/ai-config.store', () => ({
  useAiConfigStore: Object.assign(jest.fn(), {
    getState: () => mockAiConfigState,
    subscribe: (listener: (
      state: MockAiConfigState,
      previousState: MockAiConfigState,
    ) => void) => {
      mockStoreListeners.add(listener)
      return () => mockStoreListeners.delete(listener)
    },
  }),
}))
jest.mock('@/src/infrastructure/ai/services/ai.service', () => ({
  AiService: jest.fn().mockImplementation(() => ({})),
}))
jest.mock('@/src/core/use-cases/ai/query-ai.use-case', () => ({
  QueryAiUseCase: jest.fn().mockImplementation(() => ({ execute: mockQuery })),
}))
jest.mock('@/src/infrastructure/ai/streaming/stream-orchestrator', () => ({
  StreamOrchestrator: jest.fn().mockImplementation(() => ({ stream: mockStream })),
}))

describe('useUnifiedAi cancellation', () => {
  it.each([['MedicalSummaryCardProgressTimeoutError','timeout'],['AbortError','aborted']])('preserves %s in the consented full report',async(name,outcome)=>{
    const controller=new AbortController()
    mockStream.mockImplementationOnce(async options=>{options.onChunk('synthetic partial');const reason=new Error('synthetic');reason.name=name;controller.abort(reason)})
    const {result}=renderHook(()=>useUnifiedAi())
    await act(async()=>{await result.current.stream([{role:'user',content:'synthetic'}],{modelId:'gpt-5.4-nano',operationKey:'PRIVATE-PATIENT',diagnosticFeature:'medical-summary',signal:controller.signal,summaryDiagnostics:{runId:'10000000-0000-4000-8000-000000000001',attempt:1,lane:'full',inspect:()=> 'incomplete'}})})
    const report=JSON.parse(buildSummaryReport(useAiExecutionDiagnosticsStore.getState().records))
    expect(report.executions[0].outcome).toBe(outcome)
  })
  it('hands a finished summary request to its run even when the store no longer holds that run', async () => {
    useAiExecutionDiagnosticsStore.getState().clearAll()
    mockStream.mockImplementationOnce(async options=>options.onChunk('SYNTHETIC INVALID'))
    const onRecord = jest.fn()
    const {result}=renderHook(()=>useUnifiedAi())
    await act(async()=>{await result.current.stream([{role:'user',content:'synthetic'}],{
      modelId:'gpt-5.4-nano',operationKey:'synthetic-summary',diagnosticFeature:'medical-summary',summaryDiagnostics:{runId:'10000000-0000-4000-8000-000000000001',attempt:1,lane:'full',inspect:()=> 'invalid',onRecord},
    })})
    expect(useAiExecutionDiagnosticsStore.getState().records).toEqual([])
    expect(onRecord).toHaveBeenCalledTimes(1)
    expect(onRecord.mock.calls[0][0]).toMatchObject({status:'error',outcome:'parse_failed',outputData:'SYNTHETIC INVALID',technical:{attempt:1,parse_state:'invalid'}})
  })
  it('classifies a completed unparseable response as parse phase', async () => {
    const permission = mockCollectorPermission()
    window.history.replaceState({}, '', '/?site=vghtpe')
    jest.mocked(fetch).mockResolvedValue({status:201} as Response)
    mockStream.mockImplementationOnce(async options=>options.onChunk('SYNTHETIC INVALID'))
    const {result}=renderHook(()=>useUnifiedAi())
    try {
      await act(async()=>{await result.current.stream([{role:'user',content:'synthetic'}],{
        modelId:'gpt-5.4-nano',operationKey:'synthetic-summary',diagnosticFeature:'medical-summary',summaryDiagnostics:{runId:'10000000-0000-4000-8000-000000000001',attempt:1,lane:'full',inspect:()=> 'invalid'},
      })})
      await waitFor(()=>expect(fetch).toHaveBeenCalled())
      expect(JSON.parse(String(jest.mocked(fetch).mock.calls.at(-1)?.[1]?.body))).toMatchObject({error_class:'parse_failed',response_complete:true,diagnostics:{phase:'parse'}})
    } finally {cancelCollectorRequests();permission.restore();window.history.replaceState({},'', '/')}
  })
  it('correlates all watchdog retries with technical-only automatic payloads', async () => {
    const permission = mockCollectorPermission()
    window.history.replaceState({}, '', '/?site=vghtpe')
    useAiExecutionDiagnosticsStore.getState().clearAll()
    useAiExecutionDiagnosticsStore.getState().beginSummaryRun('PRIVATE-PATIENT','10000000-0000-4000-8000-000000000001')
    jest.mocked(fetch).mockResolvedValue({ status: 201 } as Response)
    const { result } = renderHook(() => useUnifiedAi())
    try {
      for (let attempt = 1; attempt <= 3; attempt++) {
        const controller = new AbortController()
        mockStream.mockImplementationOnce(async (options) => {
          options.onChunk('SYNTHETIC-OUTPUT Bearer openai-key')
          const timeout = new Error('watchdog'); timeout.name = 'MedicalSummaryCardProgressTimeoutError'
          controller.abort(timeout)
        })
        await act(async () => {
          await result.current.stream([{ role: 'user', content: 'SYNTHETIC-PROMPT' }], {
            signal: controller.signal, modelId: 'gpt-5.4-nano', diagnosticFeature: 'medical-summary', operationKey: 'PRIVATE-PATIENT',
            summaryDiagnostics: { runId: '10000000-0000-4000-8000-000000000001', attempt, lane: 'full', inspect: () => 'incomplete' },
          })
        })
        await waitFor(() => expect(fetch).toHaveBeenCalledTimes(attempt))
        await new Promise(resolve => setTimeout(resolve, 0))
      }
      const wires = jest.mocked(fetch).mock.calls.map(call => JSON.parse(String(call[1]?.body)))
      expect(wires.map(w => w.diagnostics.summary_attempt.attempt)).toEqual([1, 2, 3])
      expect(wires.every(w => w.schema_version === 12 && w.error_class === 'timeout')).toBe(true)
      expect(JSON.stringify(wires)).not.toMatch(/SYNTHETIC-PROMPT|SYNTHETIC-OUTPUT|PRIVATE-PATIENT|openai-key/)
      expect(useAiExecutionDiagnosticsStore.getState().records).toHaveLength(3)
      expect(useAiExecutionDiagnosticsStore.getState().records[0].outputData).not.toContain('openai-key')
    } finally { cancelCollectorRequests(); permission.restore(); window.history.replaceState({}, '', '/') }
  })
  it.each(['query', 'stream'] as const)('completes %s while an enabled collector is offline, without forwarding full diagnostics', async (transport) => {
    const permission = mockCollectorPermission()
    window.history.replaceState({}, '', '/?site=vghtpe')

    jest.mocked(fetch).mockRejectedValue(new Error('collector offline'))
    if (transport === 'query') mockQuery.mockResolvedValueOnce({ text: 'SYNTHETIC-ANSWER', metadata: {} })
    else mockStream.mockImplementationOnce(async (options) => { options.onChunk('SYNTHETIC-ANSWER') })
    try {
      const { result } = renderHook(() => useUnifiedAi())
      let answer: string | undefined
      await act(async () => {
        answer = await result.current[transport]([{ role: 'user', content: 'SYNTHETIC-CLINICAL-TEXT' }], {
          modelId: 'gpt-5.4-nano', operationKey: 'SYNTHETIC-PATIENT-ID', diagnosticFeature: 'medical-summary',
        })
      })
      expect(answer).toBe('SYNTHETIC-ANSWER')
      expect(result.current.error).toBeNull()
      expect(result.current.isLoading).toBe(false)
      await waitFor(() => expect(fetch).toHaveBeenCalled())
      const wire = String(jest.mocked(fetch).mock.calls.at(-1)?.[1]?.body)
      expect(wire).not.toMatch(/SYNTHETIC-CLINICAL-TEXT|SYNTHETIC-PATIENT-ID|SYNTHETIC-ANSWER|messages|outputData/)
      expect(JSON.parse(wire)).toMatchObject({ feature: 'summary', sample_kind: 'request', status: 'completed' })
    } finally { cancelCollectorRequests(); permission.restore(); window.history.replaceState({}, '', '/') }
  })
  it.each(['stream', 'query'] as const)('keeps actual provenance in %s diagnostics and forwards it to result owners', async (transport) => {
    const execution = reportModelExecution(createModelExecution('gemini-4-hydrogen'), 'gemini-3.1-flash-lite')
    if (transport === 'stream') mockStream.mockImplementationOnce(async (options) => {
      options.onModelExecution(execution)
      options.onChunk('actual Lite answer')
    })
    else mockQuery.mockResolvedValueOnce({ text: 'actual Lite answer', metadata: { modelId: 'gemini-3.1-flash-lite', modelExecution: execution } })
    const onModelExecution = jest.fn()
    const { result } = renderHook(() => useUnifiedAi())
    await act(async () => {
      await result.current[transport]([{ role: 'user', content: 'hello' }], { modelId: 'gemini-4-hydrogen', onModelExecution })
    })
    expect(onModelExecution).toHaveBeenCalledWith(execution)
    expect(useAiExecutionDiagnosticsStore.getState().records.at(-1)).toMatchObject({
      modelId: 'gemini-3.1-flash-lite', modelName: 'Gemini 3.1 Flash-Lite', modelExecution: execution,
    })
  })

  beforeEach(() => {
    useAiExecutionDiagnosticsStore.getState().clearAll()
    useAiExecutionDiagnosticsStore.getState().beginSummaryRun('PRIVATE-PATIENT', '10000000-0000-4000-8000-000000000001')
    useAiExecutionDiagnosticsStore.getState().beginSummaryRun('synthetic-summary', '10000000-0000-4000-8000-000000000001')
    jest.clearAllMocks()
    mockStoreListeners.clear()
    mockAiConfigState = {
      apiKey: 'openai-key',
      geminiKey: '',
      claudeKey: '',
      openAiCompatibleProfiles: [],
    }
  })

  it('throws after an adapter resolves an aborted structured stream', async () => {
    let finishStream!: () => void
    mockStream.mockImplementationOnce(async (options: {
      onChunk: (chunk: string) => void
    }) => {
      options.onChunk('{"partial":true')
      await new Promise<void>((resolve) => { finishStream = resolve })
    })
    const onComplete = jest.fn()
    const { result } = renderHook(() => useUnifiedAi())

    let streaming!: Promise<string>
    act(() => {
      streaming = result.current.stream(
        [{ role: 'user', content: 'summarise' }],
        {
          modelId: 'gpt-5.4-nano',
          throwOnAbort: true,
          onComplete,
        },
      )
    })
    await waitFor(() => expect(mockStream).toHaveBeenCalledTimes(1))

    act(() => result.current.stop())
    let rejection: unknown
    await act(async () => {
      finishStream()
      try {
        await streaming
      } catch (error) {
        rejection = error
      }
    })

    expect(rejection).toBeInstanceOf(Error)
    expect((rejection as Error).name).toBe('AbortError')
    expect(onComplete).not.toHaveBeenCalled()
    expect(result.current.isLoading).toBe(false)
  })

  it('captures fresh credentials and forwards request policy options for every stream', async () => {
    mockStream.mockResolvedValueOnce(undefined)
    const { result } = renderHook(() => useUnifiedAi())
    const capturedStream = result.current.stream

    act(() => setMockAiConfigState({ apiKey: 'replacement-openai-key' }))
    await act(async () => {
      await capturedStream(
        [{ role: 'user', content: 'structured summary' }],
        {
          modelId: 'gpt-6.1-terra',
          temperature: 0.2,
          maxTokens: 2048,
          responseFormat: 'json',
          reasoningEffort: 'low',
          textVerbosity: 'high',
        },
      )
    })

    expect(mockStream).toHaveBeenCalledWith(expect.objectContaining({
      model: 'gpt-6.1-terra',
      apiKey: 'replacement-openai-key',
      temperature: 0.2,
      maxTokens: 2048,
      responseFormat: 'json',
      reasoningEffort: 'low',
      textVerbosity: 'high',
    }))
  })

  it('forwards the request to skip hidden reasoning on a non-streaming query', async () => {
    mockQuery.mockResolvedValueOnce({ text: 'SYNTHETIC-ANSWER', metadata: {} })
    const { result } = renderHook(() => useUnifiedAi())

    await act(async () => {
      await result.current.query([{ role: 'user', content: 'SYNTHETIC-PROMPT' }], {
        modelId: 'gpt-5.4-nano',
        hiddenReasoning: 'off',
      })
    })

    expect(mockQuery).toHaveBeenCalledWith(expect.objectContaining({ hiddenReasoning: 'off' }))
  })

  it('stops only the requested generation slot and leaves background work running', async () => {
    let finishFirst!: () => void
    let finishSecond!: () => void
    const signals: AbortSignal[] = []
    mockStream
      .mockImplementationOnce(async (options: { signal: AbortSignal }) => {
        signals.push(options.signal)
        await new Promise<void>((resolve) => { finishFirst = resolve })
      })
      .mockImplementationOnce(async (options: { signal: AbortSignal }) => {
        signals.push(options.signal)
        await new Promise<void>((resolve) => { finishSecond = resolve })
      })
    const { result } = renderHook(() => useUnifiedAi())

    let first!: Promise<string>
    let second!: Promise<string>
    act(() => {
      first = result.current.stream(
        [{ role: 'user', content: 'scope one' }],
        { modelId: 'gpt-5.4-nano', operationKey: 'slot-one', throwOnAbort: true },
      )
      second = result.current.stream(
        [{ role: 'user', content: 'scope two' }],
        { modelId: 'gpt-5.4-nano', operationKey: 'slot-two', throwOnAbort: true },
      )
    })
    await waitFor(() => expect(mockStream).toHaveBeenCalledTimes(2))

    act(() => result.current.stop('slot-two'))
    expect(signals[0]?.aborted).toBe(false)
    expect(signals[1]?.aborted).toBe(true)
    expect(result.current.isLoading).toBe(true)

    let secondError: unknown
    await act(async () => {
      finishSecond()
      try {
        await second
      } catch (error) {
        secondError = error
      }
    })
    expect((secondError as Error).name).toBe('AbortError')
    expect(result.current.isLoading).toBe(true)

    await act(async () => {
      finishFirst()
      await first
    })
    expect(result.current.isLoading).toBe(false)
  })

  it('lets a caller abort only one transport attempt with its own signal', async () => {
    let finishStream!: () => void
    let requestSignal!: AbortSignal
    mockStream.mockImplementationOnce(async (options: { signal: AbortSignal }) => {
      requestSignal = options.signal
      await new Promise<void>((resolve) => { finishStream = resolve })
    })
    const attemptController = new AbortController()
    const { result } = renderHook(() => useUnifiedAi())

    let streaming!: Promise<string>
    act(() => {
      streaming = result.current.stream(
        [{ role: 'user', content: 'summary attempt' }],
        {
          modelId: 'gpt-5.4-nano',
          operationKey: 'summary-slot',
          signal: attemptController.signal,
          throwOnAbort: true,
        },
      )
    })
    await waitFor(() => expect(mockStream).toHaveBeenCalledTimes(1))

    act(() => attemptController.abort())
    expect(requestSignal.aborted).toBe(true)

    let rejection: unknown
    await act(async () => {
      finishStream()
      try {
        await streaming
      } catch (error) {
        rejection = error
      }
    })
    expect((rejection as Error).name).toBe('AbortError')
    expect(result.current.isLoading).toBe(false)
  })

  it('fails closed before streaming when a captured custom-model callback loses its profile', async () => {
    const profile: OpenAiCompatibleProfile = {
      profileId: 'legacy',
      enabled: true,
      baseUrl: 'https://hospital.example/v1',
      modelId: 'hospital-7b',
      apiKey: 'local-key',
      transport: 'direct',
      contextWindowTokens: 32768,
      contextWindowSource: 'manual',
    }
    setMockAiConfigState({ openAiCompatibleProfiles: [profile] })
    const { result } = renderHook(() => useUnifiedAi())
    const capturedStream = result.current.stream

    act(() => setMockAiConfigState({ openAiCompatibleProfiles: [] }))

    let rejection: unknown
    await act(async () => {
      try {
        await capturedStream(
          [{ role: 'user', content: 'clinical data' }],
          { modelId: CUSTOM_OPENAI_MODEL_ID, throwOnAbort: true },
        )
      } catch (error) {
        rejection = error
      }
    })

    expect(rejection).toEqual(expect.objectContaining({
      message: 'OpenAI-compatible endpoint is not configured',
    }))
    expect(mockStream).not.toHaveBeenCalled()
    expect(result.current.isLoading).toBe(false)
  })

  it('aborts an in-flight request when its exact custom profile is replaced', async () => {
    const profile: OpenAiCompatibleProfile = {
      profileId: 'legacy',
      enabled: true,
      baseUrl: 'https://hospital.example/v1',
      modelId: 'hospital-7b',
      apiKey: 'old-key',
      transport: 'direct',
      contextWindowTokens: 32768,
      contextWindowSource: 'manual',
    }
    setMockAiConfigState({ openAiCompatibleProfiles: [profile] })
    let finishStream!: () => void
    let requestSignal!: AbortSignal
    mockStream.mockImplementationOnce(async (options: { signal: AbortSignal }) => {
      requestSignal = options.signal
      await new Promise<void>((resolve) => { finishStream = resolve })
    })
    const { result } = renderHook(() => useUnifiedAi())

    let streaming!: Promise<string>
    act(() => {
      streaming = result.current.stream(
        [{ role: 'user', content: 'clinical data' }],
        { modelId: CUSTOM_OPENAI_MODEL_ID, throwOnAbort: true },
      )
    })
    await waitFor(() => expect(mockStream).toHaveBeenCalledTimes(1))

    act(() => setMockAiConfigState({
      openAiCompatibleProfiles: [{
        ...profile,
        baseUrl: 'https://replacement.example/v1',
      }],
    }))
    expect(requestSignal.aborted).toBe(true)

    let rejection: unknown
    await act(async () => {
      finishStream()
      try {
        await streaming
      } catch (error) {
        rejection = error
      }
    })

    expect((rejection as Error).name).toBe('AbortError')
    expect(result.current.isLoading).toBe(false)
  })
})

describe('useUnifiedAi collector template', () => {
  it('a custom summary query reaches the collector as v9 with its template', async () => {
    const permission = mockCollectorPermission()
    window.history.replaceState({}, '', '/?site=vghtpe')
    jest.mocked(fetch).mockReset().mockResolvedValue({ status: 201 } as Response)
    mockQuery.mockResolvedValueOnce({ text: 'SYNTHETIC-ANSWER', metadata: {} })
    const { result } = renderHook(() => useUnifiedAi())
    try {
      await act(async () => {
        await result.current.query([{ role: 'user', content: 'SYNTHETIC-PROMPT' }], {
          modelId: 'gpt-5.4-nano', diagnosticFeature: 'clinical-insights', operationKey: 'PRIVATE-PATIENT',
          collectorContext: { template: { id: 'changes', title: '重要變化' } },
        })
      })
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
      const wire = JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]?.body))
      expect(wire).toMatchObject({ schema_version: 12, feature: 'insights', sample_kind: 'request',
        diagnostics: { template: { id: 'changes', title: '重要變化' } } })
      expect(JSON.stringify(wire)).not.toMatch(/SYNTHETIC-PROMPT|SYNTHETIC-ANSWER|PRIVATE-PATIENT/)
    } finally { cancelCollectorRequests(); permission.restore(); window.history.replaceState({}, '', '/') }
  })

  it.each(['query', 'stream'] as const)('a %s request reports the token counts the AI service returned', async (transport) => {
    const permission = mockCollectorPermission()
    window.history.replaceState({}, '', '/?site=vghtpe')
    jest.mocked(fetch).mockReset().mockResolvedValue({ status: 201 } as Response)
    if (transport === 'query') mockQuery.mockResolvedValueOnce({ text: 'SYNTHETIC-ANSWER', metadata: { usage: { inputTokens: 12345, outputTokens: 678 } } })
    else mockStream.mockImplementationOnce(async (options) => { options.onChunk('SYNTHETIC-ANSWER'); options.onUsage({ inputTokens: 12345, outputTokens: 678 }) })
    const { result } = renderHook(() => useUnifiedAi())
    try {
      await act(async () => {
        await result.current[transport]([{ role: 'user', content: 'SYNTHETIC-PROMPT' }], { modelId: 'gpt-5.4-nano', diagnosticFeature: 'chat' })
      })
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
      const wire = JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]?.body))
      expect(wire).toMatchObject({ schema_version: 12, feature: 'chat', sample_kind: 'request', status: 'completed' })
      expect(wire.diagnostics.usage).toEqual({ input_tokens: 12345, output_tokens: 678 })
    } finally { cancelCollectorRequests(); permission.restore(); window.history.replaceState({}, '', '/') }
  })

  it.each([
    ['a caller that names a reason', 'superseded'], ['a caller that gives none', 'unknown'], ['leaving the page', 'navigation'], ['the summary watchdog', 'timeout'],
  ] as const)('a cancelled stream reports why it was cancelled: %s → %s', async (_case, sent) => {
    const permission = mockCollectorPermission()
    window.history.replaceState({}, '', '/?site=vghtpe')
    jest.mocked(fetch).mockReset().mockResolvedValue({ status: 201 } as Response)
    mockStream.mockImplementationOnce((options: { signal: AbortSignal }) => new Promise<void>((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(Object.assign(new Error('SYNTHETIC-SECRET'), { name: 'AbortError' })), { once: true })
    }))
    const watchdog = new AbortController()
    const { result, unmount } = renderHook(() => useUnifiedAi())
    try {
      let pending!: Promise<unknown>
      act(() => {
        pending = result.current.stream([{ role: 'user', content: 'SYNTHETIC-PROMPT' }],
          { modelId: 'gpt-5.4-nano', diagnosticFeature: 'chat', operationKey: 'slot-one', throwOnAbort: true, signal: watchdog.signal }).catch(() => undefined)
      })
      await waitFor(() => expect(mockStream).toHaveBeenCalledTimes(1))
      await act(async () => {
        if (sent === 'superseded') result.current.stop('slot-one', 'superseded')
        else if (sent === 'unknown') result.current.stop('slot-one')
        else if (sent === 'navigation') unmount()
        else watchdog.abort(Object.assign(new Error('stalled'), { name: 'MedicalSummaryCardProgressTimeoutError' }))
        await pending
      })
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
      const wire = JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]?.body))
      expect(wire).toMatchObject({ schema_version: 12, status: sent === 'timeout' ? 'error' : 'aborted', error_class: sent === 'timeout' ? 'timeout' : 'aborted' })
      expect(wire.diagnostics.abort_reason).toBe(sent)
      expect(JSON.stringify(wire)).not.toContain('SYNTHETIC-SECRET')
    } finally { cancelCollectorRequests(); permission.restore(); window.history.replaceState({}, '', '/') }
  })

  it.each(['stream', 'query'] as const)('a %s that times out below the hook, without its signal being aborted, still reports the timeout reason', async (transport) => {
    const permission = mockCollectorPermission()
    window.history.replaceState({}, '', '/?site=vghtpe')
    jest.mocked(fetch).mockReset().mockResolvedValue({ status: 201 } as Response)
    const idle = Object.assign(new Error('SYNTHETIC-SECRET stream timed out'), { name: 'StreamIdleTimeoutError' })
    if (transport === 'stream') mockStream.mockRejectedValueOnce(idle)
    else mockQuery.mockRejectedValueOnce(idle)
    const { result } = renderHook(() => useUnifiedAi())
    try {
      await act(async () => {
        await result.current[transport]([{ role: 'user', content: 'SYNTHETIC-PROMPT' }], { modelId: 'gpt-5.4-nano', diagnosticFeature: 'chat' }).catch(() => undefined)
      })
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
      const wire = JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]?.body))
      expect(wire).toMatchObject({ schema_version: 12, status: 'error', error_class: 'timeout' })
      expect(wire.diagnostics.abort_reason).toBe('timeout')
      expect(JSON.stringify(wire)).not.toContain('SYNTHETIC-SECRET')
    } finally { cancelCollectorRequests(); permission.restore(); window.history.replaceState({}, '', '/') }
  })

  it('an ordinary failure carries no abort reason', async () => {
    const permission = mockCollectorPermission()
    window.history.replaceState({}, '', '/?site=vghtpe')
    jest.mocked(fetch).mockReset().mockResolvedValue({ status: 201 } as Response)
    mockStream.mockRejectedValueOnce(new Error('synthetic upstream failure'))
    const { result } = renderHook(() => useUnifiedAi())
    try {
      await act(async () => {
        await result.current.stream([{ role: 'user', content: 'SYNTHETIC-PROMPT' }], { modelId: 'gpt-5.4-nano', diagnosticFeature: 'chat' }).catch(() => undefined)
      })
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
      const wire = JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]?.body))
      expect(wire).toMatchObject({ status: 'error', error_class: 'error' })
      expect(wire.diagnostics.abort_reason).toBeUndefined()
    } finally { cancelCollectorRequests(); permission.restore(); window.history.replaceState({}, '', '/') }
  })

  it.each([['stop', 'stop'], ['length', 'length'], ['content-filter', 'content_filter'], ['tool-calls', 'tool_calls'], ['SYNTHETIC-SECRET', 'unreported'], [undefined, undefined]])(
    'a completed stream reports why the model stopped (%s → %s)', async (reported, sent) => {
    const permission = mockCollectorPermission()
    window.history.replaceState({}, '', '/?site=vghtpe')
    jest.mocked(fetch).mockReset().mockResolvedValue({ status: 201 } as Response)
    mockStream.mockImplementationOnce(async (options) => { options.onChunk('SYNTHETIC-ANSWER'); if (reported) options.onFinishReason(reported) })
    const { result } = renderHook(() => useUnifiedAi())
    try {
      await act(async () => {
        await result.current.stream([{ role: 'user', content: 'SYNTHETIC-PROMPT' }], { modelId: 'gpt-5.4-nano', diagnosticFeature: 'chat' })
      })
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
      const wire = JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]?.body))
      expect(wire).toMatchObject({ schema_version: 12, status: 'completed' })
      expect(wire.diagnostics.finish_reason).toBe(sent)
      expect(JSON.stringify(wire)).not.toContain('SYNTHETIC-SECRET')
    } finally { cancelCollectorRequests(); permission.restore(); window.history.replaceState({}, '', '/') }
  })
})
