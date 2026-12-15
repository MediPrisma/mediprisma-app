import { act, renderHook, waitFor } from "@testing-library/react"
import { useInsightGeneration } from "@/features/clinical-insights/hooks/useInsightGeneration"
import { useInsightResponsesStore } from "@/features/clinical-insights/hooks/useInsightResponsesStore"
import { AiError, AiErrorCode } from "@/src/core/errors"
import { stopProgressiveImport, useProgressiveImportStore } from '@/src/application/stores/progressive-import.store'

const mockQuery = jest.fn()
const mockStop = jest.fn()

jest.mock("@/src/application/hooks/ai/use-unified-ai.hook", () => ({
  useUnifiedAi: () => ({
    query: (...args: unknown[]) => mockQuery(...args),
    stop: (...args: unknown[]) => mockStop(...args),
  }),
}))

jest.mock("@/src/application/hooks/clinical-insights/use-generate-insight.hook", () => ({
  useGenerateInsight: () => ({
    validate: () => ({ valid: true }),
    buildMessages: () => [{ role: "user", content: "summarize" }],
    buildMetadata: (modelId: string) => ({ modelId, provider: "openai" }),
  }),
}))

jest.mock("@/src/application/providers/language.provider", () => ({
  useLanguage: () => ({ locale: "zh-TW" }),
}))

jest.mock("@/src/shared/utils/context-budget", () => ({
  preflightContextWarning: () => null,
}))

describe("useInsightGeneration provenance", () => {
  beforeEach(() => {
    useProgressiveImportStore.setState({ current: null, pendingRunId: null, stoppedRuns: {} })
    jest.useFakeTimers()
    jest.setSystemTime(new Date("2026-08-27T06:32:00.000Z"))
    jest.clearAllMocks()
    useInsightResponsesStore.setState({
      responses: {},
      panelStatus: {},
      ownerPatientId: "patient-1",
    })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  const safetyOptions = () => ({
    panels: ['first', 'second'].map(id => ({ id, title: id, prompt: 'synthetic summary', outputFormat: 'plain-text' as const, languagePolicy: 'follow-template' as const })),
    prompts: {}, context: 'synthetic context', piiLiterals: [], model: 'gpt-6-luna', modelName: 'GPT',
    contextLimit: 120_000, contextAdaptation: null, inputSignature: 'synthetic-input',
  })

  it.each(['patient-changed', 'privacy-stale'] as const)('stops automatic custom batches on %s without publishing late text or starting another module', async phase => {
    let finish!: (value: string) => void
    mockQuery.mockReset().mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve }))
    useProgressiveImportStore.setState({ current: { runId: 'run-a', importId: 'import-a', phase: 'waiting' } })
    const { result } = renderHook(() => useInsightGeneration(safetyOptions()))
    let generation!: Promise<void>
    act(() => { generation = result.current.runPanels(['first', 'second'], { automatic: true }) })
    await waitFor(() => expect(mockQuery).toHaveBeenCalledTimes(1))
    mockStop.mockClear()
    act(() => stopProgressiveImport('run-a', phase))
    expect(mockStop).toHaveBeenCalledTimes(1)
    await act(async () => { finish('late automatic text'); await generation })
    expect(useInsightResponsesStore.getState().responses).toEqual({})
    expect(mockQuery).toHaveBeenCalledTimes(1)
    mockQuery.mockResolvedValueOnce('explicit manual text')
    await act(async () => result.current.runPanel('first', { force: true }))
    expect(useInsightResponsesStore.getState().responses.first.text).toBe('explicit manual text')
  })

  it('does not cancel a newer explicit manual batch when an older automatic batch receives a safety stop', async () => {
    let finishAuto!: (value: string) => void, finishManual!: (value: string) => void
    mockQuery.mockReset()
      .mockImplementationOnce(() => new Promise<string>(resolve => { finishAuto = resolve }))
      .mockImplementationOnce(() => new Promise<string>(resolve => { finishManual = resolve }))
    useProgressiveImportStore.setState({ current: { runId: 'run-a', importId: 'import-a', phase: 'waiting' } })
    const { result } = renderHook(() => useInsightGeneration(safetyOptions()))
    let automatic!: Promise<void>, manual!: Promise<void>
    act(() => { automatic = result.current.runPanels(['first'], { automatic: true }) })
    await waitFor(() => expect(mockQuery).toHaveBeenCalledTimes(1))
    act(() => { manual = result.current.runPanel('first', { force: true }) })
    await waitFor(() => expect(mockQuery).toHaveBeenCalledTimes(2))
    mockStop.mockClear()
    act(() => stopProgressiveImport('run-a', 'privacy-stale'))
    expect(mockStop).not.toHaveBeenCalled()
    await act(async () => { finishAuto('old automatic'); finishManual('new manual'); await Promise.all([automatic, manual]) })
    expect(useInsightResponsesStore.getState().responses.first.text).toBe('new manual')
  })

  // Guard: a request generated with template A must never be shown or cached
  // as template B. If the panel's template changes while it is generating (and
  // no newer request replaces it, e.g. the auto-run cap is reached), drop it.
  it('drops a result whose panel template changed while it was generating', async () => {
    let finish!: (value: string) => void
    mockQuery.mockReset().mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve }))
    const withPrompt = (prompt: string) => ({
      ...safetyOptions(),
      panels: safetyOptions().panels.map(panel => panel.id === 'first' ? { ...panel, prompt } : panel),
    })
    const { result, rerender } = renderHook((props: { prompt: string }) => useInsightGeneration(withPrompt(props.prompt)),
      { initialProps: { prompt: 'template A' } })
    let generation!: Promise<void>
    act(() => { generation = result.current.runPanels(['first'], { automatic: true }) })
    await waitFor(() => expect(mockQuery).toHaveBeenCalledTimes(1))
    rerender({ prompt: 'template B' })
    await act(async () => { finish('text generated with template A'); await generation })
    const state = useInsightResponsesStore.getState()
    if (state.responses.first) {
      throw new Error('A result generated with an older template was published under the current template. '
        + 'Compare the template sent with the panel\'s current template before publishing (useInsightGeneration templateUnchanged).')
    }
    expect(state.panelStatus.first).toEqual({ isLoading: false, error: null })
    expect(mockQuery).toHaveBeenCalledTimes(1)
  })

  it('keeps the first module generating when the user starts a second module', async () => {
    let finishFirst!: (value: string) => void, finishSecond!: (value: string) => void
    mockQuery.mockReset()
      .mockImplementationOnce(() => new Promise<string>(resolve => { finishFirst = resolve }))
      .mockImplementationOnce(() => new Promise<string>(resolve => { finishSecond = resolve }))
    const { result } = renderHook(() => useInsightGeneration(safetyOptions()))
    let first!: Promise<void>, second!: Promise<void>
    act(() => { first = result.current.runPanel('first', { force: true }) })
    await waitFor(() => expect(mockQuery).toHaveBeenCalledTimes(1))
    act(() => { second = result.current.runPanel('second', { force: true }) })
    await waitFor(() => expect(mockQuery).toHaveBeenCalledTimes(2))

    expect(mockStop).not.toHaveBeenCalled()
    const running = useInsightResponsesStore.getState().panelStatus
    expect(running.first).toMatchObject({ isLoading: true, activeGeneration: { id: '1:first' } })
    expect(running.second).toMatchObject({ isLoading: true, activeGeneration: { id: '2:second' } })

    await act(async () => { finishSecond('second text'); await second })
    expect(useInsightResponsesStore.getState().responses.second.text).toBe('second text')
    expect(useInsightResponsesStore.getState().panelStatus.first.isLoading).toBe(true)
    await act(async () => { finishFirst('first text'); await first })
    expect(useInsightResponsesStore.getState().responses.first.text).toBe('first text')
    expect(useInsightResponsesStore.getState().panelStatus.first).toEqual({ isLoading: false, error: null })
  })

  it('stops only the module whose stop button was pressed', async () => {
    let finishFirst!: (value: string) => void, finishSecond!: (value: string) => void
    mockQuery.mockReset()
      .mockImplementationOnce(() => new Promise<string>(resolve => { finishFirst = resolve }))
      .mockImplementationOnce(() => new Promise<string>(resolve => { finishSecond = resolve }))
    const { result } = renderHook(() => useInsightGeneration(safetyOptions()))
    let first!: Promise<void>, second!: Promise<void>
    act(() => { first = result.current.runPanel('first', { force: true }) })
    await waitFor(() => expect(mockQuery).toHaveBeenCalledTimes(1))
    act(() => { second = result.current.runPanel('second', { force: true }) })
    await waitFor(() => expect(mockQuery).toHaveBeenCalledTimes(2))

    act(() => result.current.stopPanel('first'))
    expect(mockStop).toHaveBeenCalledTimes(1)
    expect(mockStop).toHaveBeenCalledWith('clinical-insight:patient-1:first', 'user_cancel')
    expect(useInsightResponsesStore.getState().panelStatus.first).toEqual({ isLoading: false, error: null })
    expect(useInsightResponsesStore.getState().panelStatus.second.isLoading).toBe(true)

    await act(async () => { finishFirst('late stopped text'); finishSecond('second text'); await Promise.all([first, second]) })
    expect(useInsightResponsesStore.getState().responses.first).toBeUndefined()
    expect(useInsightResponsesStore.getState().responses.second.text).toBe('second text')
  })

  it('does not publish a staged batch result for a module stopped and regenerated meanwhile', async () => {
    let finishSecond!: (value: string) => void
    mockQuery.mockReset().mockResolvedValueOnce('staged first text')
      .mockImplementationOnce(() => new Promise<string>(resolve => { finishSecond = resolve }))
      .mockResolvedValueOnce('regenerated first text')
    const { result } = renderHook(() => useInsightGeneration(safetyOptions()))
    let batch!: Promise<void>
    act(() => { batch = result.current.runPanels(['first', 'second']) })
    await waitFor(() => expect(mockQuery).toHaveBeenCalledTimes(2))

    act(() => result.current.stopPanel('first'))
    await act(async () => result.current.runPanel('first', { force: true }))
    expect(useInsightResponsesStore.getState().responses.first.text).toBe('regenerated first text')

    await act(async () => { finishSecond('second text'); await batch })
    expect(useInsightResponsesStore.getState().responses.first.text).toBe('regenerated first text')
    expect(useInsightResponsesStore.getState().responses.second.text).toBe('second text')
  })

  it('does not publish a staged batch result for a module stopped before the batch ends', async () => {
    let finishSecond!: (value: string) => void
    mockQuery.mockReset().mockResolvedValueOnce('staged first text')
      .mockImplementationOnce(() => new Promise<string>(resolve => { finishSecond = resolve }))
    const { result } = renderHook(() => useInsightGeneration(safetyOptions()))
    let batch!: Promise<void>
    act(() => { batch = result.current.runPanels(['first', 'second']) })
    await waitFor(() => expect(mockQuery).toHaveBeenCalledTimes(2))
    act(() => result.current.stopPanel('first'))
    await act(async () => { finishSecond('second text'); await batch })
    expect(useInsightResponsesStore.getState().responses.first).toBeUndefined()
    expect(useInsightResponsesStore.getState().responses.second.text).toBe('second text')
  })

  it('discards an uncommitted multi-module batch when stopped after its first staged response', async () => {
    let finish!: (value: string) => void
    mockQuery.mockReset().mockResolvedValueOnce('uncommitted first module')
      .mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve }))
    useProgressiveImportStore.setState({ current: { runId: 'run-a', importId: 'import-a', phase: 'waiting' } })
    const { result } = renderHook(() => useInsightGeneration(safetyOptions()))
    let generation!: Promise<void>
    act(() => { generation = result.current.runPanels(['first', 'second'], { automatic: true }) })
    await waitFor(() => expect(mockQuery).toHaveBeenCalledTimes(2))
    expect(useInsightResponsesStore.getState().responses).toEqual({})
    act(() => stopProgressiveImport('run-a', 'privacy-stale'))
    await act(async () => { finish('late second module'); await generation })
    expect(useInsightResponsesStore.getState().responses).toEqual({})
  })

  it("captures the immutable model, completion time and request duration per module", async () => {
    let finishQuery!: (value: string) => void
    mockQuery.mockImplementationOnce(() => new Promise<string>((resolve) => {
      finishQuery = resolve
    }))

    const { result } = renderHook(() => useInsightGeneration({
      panels: [{
        id: "changes",
        title: "變化摘要",
        prompt: "比較近期變化",
        outputFormat: "plain-text",
        languagePolicy: "follow-template",
      }],
      prompts: { changes: "比較近期變化" },
      context: "clinical context",
      piiLiterals: [],
      model: "gpt-6-luna",
      modelName: "GPT-6 Luna",
      contextLimit: 120_000,
      contextAdaptation: null,
      inputSignature: "input-1",
    }))

    let generation!: Promise<void>
    act(() => {
      generation = result.current.runPanel("changes", { force: true })
    })

    await waitFor(() => {
      expect(useInsightResponsesStore.getState().panelStatus.changes?.activeGeneration)
        .toMatchObject({
          id: "1:changes",
          modelName: "GPT-6 Luna",
          startedAt: new Date("2026-08-27T06:32:00.000Z").getTime(),
        })
    })

    await act(async () => {
      jest.setSystemTime(new Date("2026-08-27T06:32:18.400Z"))
      finishQuery("generated summary")
      await generation
    })

    expect(useInsightResponsesStore.getState().responses.changes).toEqual({
      text: "generated summary",
      isEdited: false,
      metadata: {
        source: "live",
        modelId: "gpt-6-luna",
        provider: "openai",
        modelName: "GPT-6 Luna",
        modelExecution: { requestedModelId: "gpt-6-luna", routedModelId: "gpt-6-luna", actualModelId: null, actualModelIds: [] },
        generatedAt: new Date("2026-08-27T06:32:18.400Z").getTime(),
        durationMs: 18_400,
        outputFormat: "plain-text",
        languagePolicy: "follow-template",
      },
    })
    expect(useInsightResponsesStore.getState().panelStatus.changes).toEqual({
      isLoading: false,
      error: null,
    })
  })

  it("bounds local custom summary output at 4,096 tokens", async () => {
    mockQuery.mockResolvedValueOnce("generated summary")

    const { result } = renderHook(() => useInsightGeneration({
      panels: [{
        id: "soap",
        title: "SOAP",
        prompt: "Generate SOAP",
        outputFormat: "markdown",
        languagePolicy: "interface-language",
      }],
      prompts: { soap: "Generate SOAP" },
      context: "clinical context",
      piiLiterals: [],
      model: "openai-compatible-custom:vghtpe-tvghbrain",
      modelName: "Tvghbrain 3.5",
      contextLimit: 262_144,
      contextAdaptation: null,
      inputSignature: "input-local",
    }))

    await act(async () => {
      await result.current.runPanel("soap", { force: true })
    })

    expect(mockQuery).toHaveBeenCalledTimes(1)
    expect(mockQuery.mock.calls[0][1]).toMatchObject({
      modelId: "openai-compatible-custom:vghtpe-tvghbrain",
      temperature: 0,
      maxTokens: 4096,
      allowTruncatedOutput: true,
      reasoningEffort: "low",
      // #782: without this a thinking model spends the 4,096 tokens on hidden
      // reasoning and the summary fails with an empty, truncated answer.
      hiddenReasoning: "off",
      // The collector names the template so the admin page can find which one failed.
      collectorContext: { template: { id: "soap", title: "SOAP" } },
    })
  })

  it("leaves a frontier-provider summary request without local output or reasoning overrides", async () => {
    mockQuery.mockResolvedValueOnce("generated summary")

    const { result } = renderHook(() => useInsightGeneration({
      panels: [{
        id: "soap",
        title: "SOAP",
        prompt: "Generate SOAP",
        outputFormat: "markdown",
        languagePolicy: "interface-language",
      }],
      prompts: { soap: "Generate SOAP" },
      context: "clinical context",
      piiLiterals: [],
      model: "gpt-5.4-nano",
      modelName: "GPT nano",
      contextLimit: 400_000,
      contextAdaptation: null,
      inputSignature: "input-frontier",
    }))

    await act(async () => {
      await result.current.runPanel("soap", { force: true })
    })

    const options = mockQuery.mock.calls[0][1]
    expect(options.modelId).toBe("gpt-5.4-nano")
    for (const key of ["hiddenReasoning", "maxTokens", "temperature", "reasoningEffort", "allowTruncatedOutput"]) {
      expect(options).not.toHaveProperty(key)
    }
  })

  it("keeps partial local output and records that it was truncated", async () => {
    mockQuery.mockImplementationOnce(async (
      _messages: unknown,
      options: { onOutputTruncated?: (truncated: boolean) => void },
    ) => {
      options.onOutputTruncated?.(true)
      return "A:診斷\n部分內容"
    })

    const { result } = renderHook(() => useInsightGeneration({
      panels: [{
        id: "soap",
        title: "SOAP",
        prompt: "Generate SOAP",
        outputFormat: "markdown",
        languagePolicy: "interface-language",
      }],
      prompts: { soap: "Generate SOAP" },
      context: "clinical context",
      piiLiterals: [],
      model: "openai-compatible-custom:vghtpe-tvghbrain",
      modelName: "Tvghbrain 3.5",
      contextLimit: 262_144,
      contextAdaptation: null,
      inputSignature: "input-local",
    }))

    await act(async () => {
      await result.current.runPanel("soap", { force: true })
    })

    expect(useInsightResponsesStore.getState().responses.soap).toMatchObject({
      text: "A:診斷\n部分內容",
      metadata: { outputTruncated: true },
    })
    expect(useInsightResponsesStore.getState().panelStatus.soap.error).toBeNull()
  })

  it("keeps an empty truncation error when no partial text is available", async () => {
    const truncated = new AiError(
      'OpenAI-compatible local model output limit reached; response incomplete',
      AiErrorCode.OUTPUT_TRUNCATED,
    )
    mockQuery.mockRejectedValueOnce(truncated)

    const { result } = renderHook(() => useInsightGeneration({
      panels: [{
        id: "soap",
        title: "SOAP",
        prompt: "Generate SOAP",
        outputFormat: "markdown",
        languagePolicy: "interface-language",
      }],
      prompts: { soap: "Generate SOAP" },
      context: "clinical context",
      piiLiterals: [],
      model: "openai-compatible-custom:vghtpe-tvghbrain",
      modelName: "Tvghbrain 3.5",
      contextLimit: 262_144,
      contextAdaptation: null,
      inputSignature: "input-local",
    }))

    await act(async () => {
      await result.current.runPanel("soap", { force: true })
    })

    expect(useInsightResponsesStore.getState().panelStatus.soap.error).toBe(truncated)
    expect(useInsightResponsesStore.getState().responses.soap).toBeUndefined()
  })
})
