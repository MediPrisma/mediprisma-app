/** @jest-environment node */
import { APICallError, RetryError } from 'ai'
import { AiError, AiErrorCode } from '@/src/core/errors'
import {
  VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID,
  VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID,
} from '@/src/application/launch/medcloud-launch-context'
import {
  hospitalModelFailure,
  hospitalModelFallbackFor,
  hospitalModelKnownUnavailable,
  markHospitalModelUnavailable,
  resetHospitalModelAvailability,
} from '@/src/application/hooks/ai/hospital-model-fallback'

const originalEnv = { ...process.env }
beforeEach(() => { process.env.NEXT_PUBLIC_INTRANET_AI_ORIGIN = 'https://ai-vghtpe.mediprisma.tw'; resetHospitalModelAvailability() })
afterEach(() => { process.env = { ...originalEnv } })

const apiError = (statusCode: number, responseBody: string) => new APICallError({
  message: 'synthetic', url: 'https://whisper.example/v1/chat/completions', requestBodyValues: {}, statusCode, responseBody,
})
// The response the hospital endpoint gave for the retired model on 2026-12-10.
const retiredModel = '{"error":{"message":"/chat/completions: Invalid model name passed in model=tvghbrain4. Call `/v1/models` to view available models for your key.","code":"400"}}'

test('only the 北榮 hospital models fall back, to GPT-6 Luna through the hospital gateway, on every 北榮 entry', () => {
  for (const path of ['/app/', '/app-staging/', '/app-hmc/']) {
    const href = `https://mediprisma.tw${path}?site=vghtpe`
    expect(hospitalModelFallbackFor(VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID, href)).toBe('gpt-6-luna')
    expect(hospitalModelFallbackFor(VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID, href)).toBe('gpt-6-luna')
    expect(hospitalModelFallbackFor('gemini-3.1-flash-lite', href)).toBeNull()
    expect(hospitalModelFallbackFor('gpt-6-luna', href)).toBeNull()
  }
  expect(hospitalModelFallbackFor(VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID, 'https://mediprisma.tw/app/')).toBeNull()
})

test('a retired or refused model is unavailable; other failures only fail this request', () => {
  expect(hospitalModelFailure(apiError(400, retiredModel))).toBe('unavailable')
  expect(hospitalModelFailure(new RetryError({ message: 'x', reason: 'maxRetriesExceeded', errors: [apiError(400, retiredModel)] }))).toBe('unavailable')
  expect(hospitalModelFailure(apiError(404, '{"error":{"message":"The model `x` does not exist"}}'))).toBe('unavailable')
  expect(hospitalModelFailure(apiError(401, '{}'))).toBe('unavailable')
  expect(hospitalModelFailure(apiError(403, '{}'))).toBe('unavailable')
  expect(hospitalModelFailure(apiError(400, '{"error":{"message":"bad request"}}'))).toBe('failed')
  expect(hospitalModelFailure(apiError(429, '{}'))).toBe('failed')
  expect(hospitalModelFailure(apiError(503, '{}'))).toBe('failed')
  expect(hospitalModelFailure(new TypeError('Failed to fetch'))).toBe('failed')
  expect(hospitalModelFailure(new AiError('timed out', AiErrorCode.TIMEOUT))).toBe('failed')
})

test('a user stop and a context overflow never fall back', () => {
  const abort = new Error('The operation was aborted'); abort.name = 'AbortError'
  expect(hospitalModelFailure(abort)).toBeNull()
  expect(hospitalModelFailure(apiError(400, '{"error":{"message":"This model\'s maximum context length is 262144 tokens"}}'))).toBeNull()
})

test('a refused model is skipped for thirty minutes, then tried again', () => {
  const id = VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID
  expect(hospitalModelKnownUnavailable(id, 0)).toBe(false)
  markHospitalModelUnavailable(id, 0)
  expect(hospitalModelKnownUnavailable(id, 29 * 60_000)).toBe(true)
  expect(hospitalModelKnownUnavailable(VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID, 1)).toBe(false)
  expect(hospitalModelKnownUnavailable(id, 30 * 60_000)).toBe(false)
})
