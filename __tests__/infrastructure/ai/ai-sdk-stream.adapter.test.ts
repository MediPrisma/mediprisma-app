const mockStreamText = jest.fn()
const mockJsonOutput = jest.fn(() => ({ kind: 'json-output' }))

jest.mock('ai', () => ({
  streamText: (...args: unknown[]) => mockStreamText(...args),
  Output: { json: () => mockJsonOutput() },
}))

jest.mock('@/src/shared/config/env.config', () => ({
  ENV_CONFIG: {
    hasChatProxy: true,
    hasGeminiProxy: true,
    hasClaudeProxy: false,
    streamIdleTimeoutMs: 60_000,
  },
}))

import { AiSdkStreamAdapter } from '@/src/infrastructure/ai/streaming/ai-sdk-stream.adapter'
import { onIntranetConnectionOutcome } from '@/src/shared/utils/intranet-connection'

function textStream(...chunks: string[]) {
  return (async function* () {
    for (const chunk of chunks) yield chunk
  })()
}

describe('AiSdkStreamAdapter manifest request policy', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockStreamText.mockReturnValue({ textStream: textStream('hello') })
  })

  it('waits 120 seconds, not longer, for Haiku to start writing', async () => {
    jest.useFakeTimers()
    try {
      mockStreamText.mockReturnValue({ textStream: (async function* () {
        await new Promise(resolve => setTimeout(resolve, 130_000))
        yield 'summary'
      })() })
      const adapter = new AiSdkStreamAdapter({ create: () => ({ model: {}, isGemini: false }) } as any)
      const onChunk = jest.fn()
      const run = adapter.stream({ model: 'claude-haiku-5-5', apiKey: 'test-key',
        messages: [{ role: 'user', content: 'Synthetic only.' }],
        signal: new AbortController().signal, onChunk })
      const outcome = expect(run).rejects.toThrow(/timed out/i)
      await jest.advanceTimersByTimeAsync(119_000)
      expect(onChunk).not.toHaveBeenCalled()
      await jest.advanceTimersByTimeAsync(1_001)
      await outcome
      expect(onChunk).not.toHaveBeenCalled()
    } finally { jest.useRealTimers() }
  })

  it('still honours a caller-specified short timeout for Haiku', async () => {
    mockStreamText.mockReturnValue({ textStream: { [Symbol.asyncIterator]: () => ({
      next: () => new Promise(() => {}), return: async () => ({ done: true }),
    }) } })
    const adapter = new AiSdkStreamAdapter({ create: () => ({ model: {}, isGemini: false }) } as any)
    await expect(adapter.stream({ model: 'claude-haiku-5-5', apiKey: 'test-key',
      messages: [{ role: 'user', content: 'Synthetic only.' }],
      signal: new AbortController().signal, idleTimeoutMs: 10, onChunk: jest.fn(),
    })).rejects.toThrow(/timed out/i)
  })

  it('uses manifest policy for Responses models and forwards structured options', async () => {
    const create = jest.fn(() => ({ model: { kind: 'responses' }, isGemini: false }))
    const adapter = new AiSdkStreamAdapter({ create } as any)
    const onChunk = jest.fn()

    await adapter.stream({
      model: 'gpt-6.1-terra',
      messages: [{ role: 'user', content: 'hello' }],
      apiKey: 'personal-key',
      signal: new AbortController().signal,
      temperature: 0.2,
      maxTokens: 2048,
      responseFormat: 'json',
      onChunk,
    })

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      modelId: 'gpt-6.1-terra',
      apiKey: 'personal-key',
      useProxy: false,
    }))
    expect(mockStreamText).toHaveBeenCalledWith(expect.objectContaining({
      model: { kind: 'responses' },
      maxOutputTokens: 2048,
      output: { kind: 'json-output' },
    }))
    expect(mockStreamText.mock.calls[0][0]).not.toHaveProperty('temperature')
    expect(onChunk).toHaveBeenCalledWith('hello')
  })

  it('keeps Luna selected and uses the proxy when no personal key is present', async () => {
    const create = jest.fn(() => ({ model: { kind: 'responses' }, isGemini: false }))
    const adapter = new AiSdkStreamAdapter({ create } as any)

    await adapter.stream({
      model: 'gpt-6-luna',
      messages: [{ role: 'user', content: 'hello' }],
      apiKey: null,
      signal: new AbortController().signal,
      onChunk: jest.fn(),
    })

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      modelId: 'gpt-6-luna',
      apiKey: undefined,
      useProxy: true,
    }))
  })

  it.each([
    [null, true],
    ['personal-gemini-key', false],
  ] as const)('keeps Gemini 3.8 selected with personal key %s', async (apiKey, useProxy) => {
    const create = jest.fn(() => ({ model: { kind: 'gemini' }, isGemini: true }))
    const adapter = new AiSdkStreamAdapter({ create } as any)

    await adapter.stream({
      model: 'gemini-4-hydrogen',
      messages: [{ role: 'user', content: 'hello' }],
      apiKey,
      signal: new AbortController().signal,
      onChunk: jest.fn(),
    })

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      modelId: 'gemini-4-hydrogen',
      apiKey: apiKey ?? undefined,
      useProxy,
    }))
  })

  it('forwards reasoning effort only for a configured custom gpt-oss model', async () => {
    const create = jest.fn(() => ({ model: { kind: 'chat' }, isGemini: false }))
    const adapter = new AiSdkStreamAdapter({ create } as any)

    await adapter.stream({
      model: 'openai-compatible-custom:test-profile',
      messages: [{ role: 'user', content: 'hello' }],
      apiKey: null,
      openAiCompatible: {
        enabled: true,
        baseUrl: 'https://hospital.example/v1',
        modelId: 'gpt-oss:20b',
        apiKey: null,
      },
      signal: new AbortController().signal,
      reasoningEffort: 'low',
      onChunk: jest.fn(),
    })

    expect(mockStreamText).toHaveBeenCalledWith(expect.objectContaining({
      providerOptions: { openai: { reasoningEffort: 'low' } },
    }))
  })

  it('forwards reasoning effort to the intranet Luna and to no other built-in model', async () => {
    const create = jest.fn(() => ({ model: { kind: 'responses' }, isGemini: false }))
    const adapter = new AiSdkStreamAdapter({ create } as any)
    const request = {
      messages: [{ role: 'user', content: 'hello' }],
      apiKey: 'personal-key',
      signal: new AbortController().signal,
      reasoningEffort: 'low' as const,
      onChunk: jest.fn(),
    }

    await adapter.stream({ ...request, model: 'gpt-6-luna' })
    expect(mockStreamText.mock.calls[0][0]).toMatchObject({
      providerOptions: { openai: { reasoningEffort: 'low', forceReasoning: true } },
    })

    await adapter.stream({ ...request, model: 'gpt-6.1-terra' })
    expect(mockStreamText.mock.calls[1][0]).not.toHaveProperty('providerOptions')
  })

  it('omits reasoning effort for non-gpt-oss custom models', async () => {
    const create = jest.fn(() => ({ model: { kind: 'chat' }, isGemini: false }))
    const adapter = new AiSdkStreamAdapter({ create } as any)

    await adapter.stream({
      model: 'openai-compatible-custom:test-profile',
      messages: [{ role: 'user', content: 'hello' }],
      apiKey: null,
      openAiCompatible: {
        enabled: true,
        baseUrl: 'https://hospital.example/v1',
        modelId: 'gemma4:31b',
        apiKey: null,
      },
      signal: new AbortController().signal,
      reasoningEffort: 'low',
      onChunk: jest.fn(),
    })

    expect(mockStreamText.mock.calls[0][0]).not.toHaveProperty('providerOptions')
  })

  it('applies fixed-one sampling without inspecting a model prefix', async () => {
    const create = jest.fn(() => ({ model: { kind: 'chat' }, isGemini: false }))
    const adapter = new AiSdkStreamAdapter({ create } as any)

    await adapter.stream({
      model: 'gpt-5.4-nano',
      messages: [{ role: 'user', content: 'hello' }],
      apiKey: 'personal-key',
      signal: new AbortController().signal,
      temperature: 0.2,
      onChunk: jest.fn(),
    })

    expect(mockStreamText).toHaveBeenCalledWith(expect.objectContaining({ temperature: 1 }))
  })

  it('omits sampling parameters for Claude 5 adaptive-thinking models', async () => {
    const create = jest.fn(() => ({ model: { kind: 'claude' }, isGemini: false }))
    const adapter = new AiSdkStreamAdapter({ create } as any)

    await adapter.stream({
      model: 'claude-opus-5-5',
      messages: [{ role: 'user', content: 'hello' }],
      apiKey: 'personal-key',
      signal: new AbortController().signal,
      temperature: 0.2,
      onChunk: jest.fn(),
    })

    expect(mockStreamText.mock.calls[0][0]).not.toHaveProperty('temperature')
  })

  it('fails before provider creation for an unregistered model', async () => {
    const create = jest.fn()
    const adapter = new AiSdkStreamAdapter({ create } as any)

    await expect(adapter.stream({
      model: 'unregistered-future-model',
      messages: [{ role: 'user', content: 'hello' }],
      apiKey: 'personal-key',
      signal: new AbortController().signal,
      onChunk: jest.fn(),
    })).rejects.toThrow('Unsupported AI model')
    expect(create).not.toHaveBeenCalled()
    expect(mockStreamText).not.toHaveBeenCalled()
  })

  it.each([
    ['tvghbrain 直連', { baseUrl: 'https://whisper.vghtpe.gov.tw:30001/v1' }, ['unreachable']],
    ['經院內 gateway', { baseUrl: 'https://ai-vghtpe.example/v1', transport: 'intranet-ai-gateway' as const }, ['unreachable']],
    ['院外自訂端點', { baseUrl: 'https://hospital.example/v1' }, []],
  ])('串流逾時：%s 回報連線結果 %j', async (_name, endpoint, expected) => {
    mockStreamText.mockReturnValue({ textStream: { [Symbol.asyncIterator]: () => ({
      next: () => new Promise(() => {}), return: async () => ({ done: true }),
    }) } })
    const seen: string[] = []
    const stop = onIntranetConnectionOutcome((outcome) => seen.push(outcome))
    const adapter = new AiSdkStreamAdapter({ create: () => ({ model: {}, isGemini: false }) } as any)
    await expect(adapter.stream({
      model: 'openai-compatible-custom:test-profile', apiKey: null,
      openAiCompatible: { enabled: true, modelId: 'tvghbrain3.5', apiKey: null, ...endpoint },
      messages: [{ role: 'user', content: 'Synthetic only.' }],
      signal: new AbortController().signal, idleTimeoutMs: 10, onChunk: jest.fn(),
    })).rejects.toThrow(/timed out/i)
    stop()
    expect(seen).toEqual(expected)
  })

  it('使用者按停止不算連線結果', async () => {
    const controller = new AbortController()
    mockStreamText.mockReturnValue({ textStream: { [Symbol.asyncIterator]: () => ({
      next: () => new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
      return: async () => ({ done: true }),
    }) } })
    const seen: string[] = []
    const stop = onIntranetConnectionOutcome((outcome) => seen.push(outcome))
    const adapter = new AiSdkStreamAdapter({ create: () => ({ model: {}, isGemini: false }) } as any)
    const run = adapter.stream({
      model: 'openai-compatible-custom:test-profile', apiKey: null,
      openAiCompatible: { enabled: true, baseUrl: 'https://whisper.vghtpe.gov.tw:30001/v1', modelId: 'tvghbrain3.5', apiKey: null },
      messages: [{ role: 'user', content: 'Synthetic only.' }],
      signal: controller.signal, idleTimeoutMs: 60_000, onChunk: jest.fn(),
    })
    controller.abort()
    await run
    stop()
    expect(seen).toEqual([])
  })
})

