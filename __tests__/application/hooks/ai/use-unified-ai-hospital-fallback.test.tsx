import { act, renderHook } from '@testing-library/react'
import { APICallError } from 'ai'
import { useUnifiedAi } from '@/src/application/hooks/ai/use-unified-ai.hook'
import { resetHospitalModelAvailability } from '@/src/application/hooks/ai/hospital-model-fallback'
import {
  createVghtpeTvghbrainRuntimeProfile,
  VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID,
} from '@/src/application/launch/medcloud-launch-context'
import { modelExecutionNotice } from '@/src/shared/utils/ai-model-execution'
import type { AiModelExecution } from '@/src/core/entities/ai-model-execution.entity'

const mockStream = jest.fn()
const mockQuery = jest.fn()
const mockState = {
  apiKey: null, geminiKey: '', claudeKey: '',
  openAiCompatibleProfiles: [createVghtpeTvghbrainRuntimeProfile('synthetic-key')],
}
jest.mock('@/src/application/stores/ai-config.store', () => ({
  useAiConfigStore: Object.assign(jest.fn(), { getState: () => mockState, subscribe: () => () => undefined }),
}))
jest.mock('@/src/infrastructure/ai/services/ai.service', () => ({ AiService: jest.fn().mockImplementation(() => ({})) }))
jest.mock('@/src/core/use-cases/ai/query-ai.use-case', () => ({
  QueryAiUseCase: jest.fn().mockImplementation(() => ({ execute: mockQuery })),
}))
jest.mock('@/src/infrastructure/ai/streaming/stream-orchestrator', () => ({
  StreamOrchestrator: jest.fn().mockImplementation(() => ({ stream: mockStream })),
}))

const hospital = VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID
const messages = [{ role: 'user' as const, content: 'Synthetic question' }]
// What the endpoint answered for the retired tvghbrain4 on 2026-12-10.
const refused = () => new APICallError({ message: 'Bad Request', url: 'https://whisper.example/v1/chat/completions',
  requestBodyValues: {}, statusCode: 400,
  responseBody: '{"error":{"message":"/chat/completions: Invalid model name passed in model=tvghbrain3.5."}}' })
const unavailableService = () => new APICallError({ message: 'Service Unavailable', url: 'https://whisper.example/v1/chat/completions',
  requestBodyValues: {}, statusCode: 503, responseBody: '{}' })

const originalEnv = { ...process.env }
beforeEach(() => {
  process.env.NEXT_PUBLIC_INTRANET_AI_ORIGIN = 'https://ai-vghtpe.mediprisma.tw'
  window.history.replaceState({}, '', '/app/?site=vghtpe')
  mockStream.mockReset(); mockQuery.mockReset()
  resetHospitalModelAvailability()
})
afterEach(() => { process.env = { ...originalEnv }; window.history.replaceState({}, '', '/') })

function render() {
  const onError = jest.fn()
  const hook = renderHook(() => useUnifiedAi({ onError }))
  return { ...hook, onError }
}

test('a refused hospital model streams the same request once on GPT-6 Luna through the hospital gateway and says so', async () => {
  mockStream
    .mockImplementationOnce(async () => { throw refused() })
    .mockImplementationOnce(async config => {
      // As the real adapter does before sending.
      config.onModelExecution({ requestedModelId: config.requestedModelId ?? config.model, routedModelId: config.model, actualModelId: null, actualModelIds: [] })
      config.onChunk('Synthetic answer')
    })
  const executions: AiModelExecution[] = []
  const { result, onError } = render()
  let text = ''
  await act(async () => { text = await result.current.stream(messages, { modelId: hospital, onModelExecution: e => executions.push(e) }) })
  expect(text).toBe('Synthetic answer')
  expect(mockStream).toHaveBeenCalledTimes(2)
  expect(mockStream.mock.calls[0][0]).toMatchObject({ model: hospital, maxRetries: 0 })
  expect(mockStream.mock.calls[0][0].intranetOnly).toBeUndefined()
  expect(mockStream.mock.calls[1][0]).toMatchObject({ model: 'gpt-6-luna', intranetOnly: true, requestedModelId: hospital, messages })
  expect(onError).not.toHaveBeenCalled()
  expect(result.current.error).toBeNull()
  const last = executions.at(-1)!
  expect(last).toMatchObject({ requestedModelId: hospital, routedModelId: 'gpt-6-luna', fallbackFrom: 'tvghbrain3.5' })
  expect(modelExecutionNotice(last, 'zh-TW')).toBe('改由 GPT-6 Luna 產生（經醫院 gateway 送至 Azure，Global 處理範圍）。')
})

test('after a refusal the page sends that model straight to the fallback; a passing failure does not', async () => {
  mockStream.mockImplementationOnce(async () => { throw refused() }).mockImplementation(async config => { config.onChunk('ok') })
  const { result } = render()
  await act(async () => { await result.current.stream(messages, { modelId: hospital }) })
  await act(async () => { await result.current.stream(messages, { modelId: hospital }) })
  expect(mockStream.mock.calls.map(([c]) => c.model)).toEqual([hospital, 'gpt-6-luna', 'gpt-6-luna'])

  resetHospitalModelAvailability(); mockStream.mockReset()
  mockStream.mockImplementationOnce(async () => { throw unavailableService() }).mockImplementation(async config => { config.onChunk('ok') })
  await act(async () => { await result.current.stream(messages, { modelId: hospital }) })
  await act(async () => { await result.current.stream(messages, { modelId: hospital }) })
  expect(mockStream.mock.calls.map(([c]) => c.model)).toEqual([hospital, 'gpt-6-luna', hospital])
})

test('a non-streamed request (Insights) falls back the same way', async () => {
  mockQuery.mockRejectedValueOnce(unavailableService()).mockResolvedValueOnce({ text: 'Synthetic insight', metadata: {} })
  const { result } = render()
  let text = ''
  await act(async () => { text = await result.current.query(messages, { modelId: hospital }) })
  expect(text).toBe('Synthetic insight')
  expect(mockQuery.mock.calls.map(([r]) => [r.modelId, r.intranetOnly])).toEqual([[hospital, undefined], ['gpt-6-luna', true]])
})

test('no fallback once text has reached the clinician, after a stop, or when Luna fails too', async () => {
  const { result, onError } = render()
  mockStream.mockImplementationOnce(async config => { config.onChunk('Partial'); throw unavailableService() })
  await act(async () => { await expect(result.current.stream(messages, { modelId: hospital })).rejects.toThrow() })
  expect(mockStream).toHaveBeenCalledTimes(1)
  expect(onError).toHaveBeenCalledTimes(1)

  mockStream.mockReset()
  const controller = new AbortController()
  mockStream.mockImplementationOnce(async () => { controller.abort(); throw unavailableService() })
  await act(async () => { await result.current.stream(messages, { modelId: hospital, signal: controller.signal }) })
  expect(mockStream).toHaveBeenCalledTimes(1)

  mockStream.mockReset(); onError.mockReset()
  mockStream.mockImplementation(async () => { throw unavailableService() })
  await act(async () => { await expect(result.current.stream(messages, { modelId: hospital })).rejects.toThrow() })
  expect(mockStream).toHaveBeenCalledTimes(2)
  expect(onError).toHaveBeenCalledTimes(1)
})

test('cloud models and non-hospital entries never fall back', async () => {
  const { result } = render()
  mockStream.mockImplementation(async () => { throw unavailableService() })
  await act(async () => { await expect(result.current.stream(messages, { modelId: 'gemini-3.1-flash-lite' })).rejects.toThrow() })
  expect(mockStream).toHaveBeenCalledTimes(1)
  window.history.replaceState({}, '', '/app/')
  await act(async () => { await expect(result.current.stream(messages, { modelId: hospital })).rejects.toThrow() })
  expect(mockStream).toHaveBeenCalledTimes(2)
  expect(mockStream.mock.calls.every(([c]) => c.model !== 'gpt-6-luna')).toBe(true)
})
