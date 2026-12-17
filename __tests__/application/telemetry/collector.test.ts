import { beginCollectorObservation, collectorError, collectorHttpStatus, collectorGatewayFailure, collectorFeature, collectorStatus, cancelCollectorRequests } from '@/src/application/telemetry/collector'
import { collectorEventV12Schema } from '@/src/shared/contracts/collector-event'
import { AiError, AiErrorCode } from '@/src/core/errors'
import { runGenerationJob } from '@/src/application/hooks/ai-generation/run-generation-job'
import { createAiResultStore } from '@/src/application/hooks/ai-generation/create-ai-result-store'
import { MODEL_CATALOG } from '@/src/shared/constants/ai-models.constants'
import { mockCollectorPermission } from '../../helpers/collector-permissions'
import { collectorAppSurface } from '@/src/infrastructure/telemetry/collector'
import { rememberLocalBundleVersion } from '@/src/infrastructure/fhir/services/local-bundle-version'

jest.mock('@/src/infrastructure/cache/encrypted-session-cache', () => ({ saveEncryptedCache: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/src/application/telemetry/usage-analytics', () => ({ trackEvent: jest.fn() }))

const TOKEN = 'synthetic-token-'.repeat(4)
const mockGetToken = jest.fn()
jest.mock('@/src/infrastructure/telemetry/collector-auth', () => ({
  captureCollectorAuth: jest.fn(async () => ({ getToken: mockGetToken })),
}))
import { captureCollectorAuth } from '@/src/infrastructure/telemetry/collector-auth'
const start = () => beginCollectorObservation({ feature: 'summary', modelId: 'gpt-5.4-nano', sampleKind: 'feature', mode: 'structured' })
const settle = async () => { for (let i = 0; i < 24; i++) await Promise.resolve() }
const body = () => JSON.parse(jest.mocked(fetch).mock.calls.at(-1)![1]!.body as string)
let permission: ReturnType<typeof mockCollectorPermission>

beforeEach(() => {
  rememberLocalBundleVersion(null)
  cancelCollectorRequests()
  jest.useFakeTimers()
  localStorage.clear()
  permission = mockCollectorPermission()
  mockGetToken.mockReset().mockResolvedValue(TOKEN)
  jest.mocked(captureCollectorAuth).mockClear()
  jest.mocked(fetch).mockReset().mockResolvedValue({ status: 201 } as Response)
  window.history.replaceState({}, '', '/?site=vghtpe')
  delete process.env.NEXT_PUBLIC_COLLECTOR_ORIGIN
})
afterEach(async () => { cancelCollectorRequests(); await settle(); permission.restore(); jest.useRealTimers() })

test.each(['/', '/?site=hmc', '/app-hmc/', '/app-hmc/?site=hmc', '/?site=VGHTPE', '/?site=', '/?site=vghtpe&site=hmc', '/?site=vghtpe&site=vghtpe'])('zero collector traffic and no enablement on %s', async (url) => {
  window.history.replaceState({}, '', url)
  expect(collectorStatus().enabled).toBe(false)
  start().finish({ outcome: 'ok' })
  await settle()
  expect(fetch).not.toHaveBeenCalled()
  expect(captureCollectorAuth).not.toHaveBeenCalled()
  expect(permission.query).not.toHaveBeenCalled()
  expect(localStorage.length).toBe(0)
})

test.each(['/?site=vghtpe', '/app/?site=vghtpe', '/app-hmc/?site=vghtpe'])('automatically sends with existing permission on %s regardless of pathname', async (url) => {
  window.history.replaceState({}, '', url)
  expect(collectorStatus().enabled).toBe(true)
  expect(collectorAppSurface()).toBe(url.startsWith('/app-hmc') ? 'app-hmc' : url.startsWith('/app/') ? 'app' : 'other')
  start().finish({ outcome: 'ok' })
  await settle()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(body().site).toBe('vghtpe')
  expect(body().app_surface).toBe(url.startsWith('/app-hmc') ? 'app-hmc' : url.startsWith('/app/') ? 'app' : 'other')
  expect(collectorEventV12Schema.safeParse(body()).success).toBe(true)
})

test.each(['prompt', 'denied'] as const)('permission %s skips telemetry without changing clinical success or cache', async (state) => {
  permission.status.state = state
  const before = collectorStatus().dropped
  const store = createAiResultStore<{ result: string }>()
  const result = await runGenerationJob({ store, key: 'synthetic-slot', cacheKey: 'synthetic-cache',
    analytics: { surface: 'summary', modelId: 'gpt-5.4-nano' }, produce: async () => ({ result: 'synthetic-success' }) })
  await settle()
  expect(result).toEqual({ result: 'synthetic-success' })
  expect(store.getState().byKey['synthetic-slot']).toEqual(result)
  expect(store.getState().running['synthetic-slot']).toBe(false)
  expect(store.getState().errors['synthetic-slot']).toBeFalsy()
  expect(permission.query).toHaveBeenCalledTimes(1)
  expect(fetch).not.toHaveBeenCalled()
  expect(mockGetToken).not.toHaveBeenCalled()
  expect(collectorStatus()).toMatchObject({ enabled: true, dropped: before + 1, in_flight: 0, cooling_down: false })
})

test.each(['missing API', 'missing query', 'query throws', 'unsupported names', 'query rejects', 'invalid status'])('%s never falls back to a permission-triggering fetch', async (scenario) => {
  if (scenario === 'missing API') Object.defineProperty(navigator, 'permissions', { configurable: true, value: undefined })
  if (scenario === 'missing query') Object.defineProperty(navigator, 'permissions', { configurable: true, value: {} })
  if (scenario === 'query throws') permission.query.mockImplementation(() => { throw new Error('unavailable') })
  if (scenario === 'unsupported names') permission.query.mockRejectedValue(new TypeError('unsupported descriptor'))
  if (scenario === 'query rejects') permission.query.mockRejectedValue(new DOMException('blocked', 'SecurityError'))
  if (scenario === 'invalid status') permission.query.mockResolvedValue(null)
  start().finish({ outcome: 'ok' })
  await settle()
  expect(fetch).not.toHaveBeenCalled()
  expect(mockGetToken).not.toHaveBeenCalled()
  expect(collectorStatus()).toMatchObject({ in_flight: 0, cooling_down: false })
})

test.each([
  ['https://collector.mediprisma.tw', 'local-network'],
  ['https://collector.mediprisma.tw:443', 'local-network'],
  ['https://collector.invalid:8787', 'local-network'],
  ['http://127.0.0.1:8787', 'loopback-network'],
  ['http://localhost:8787', 'loopback-network'],
  ['http://[::1]:8787', 'loopback-network'],
])('queries the relevant permission for %s without touching the network first', async (origin, name) => {
  process.env.NEXT_PUBLIC_COLLECTOR_ORIGIN = origin
  permission.query.mockImplementation(async () => {
    expect(fetch).not.toHaveBeenCalled()
    expect(mockGetToken).not.toHaveBeenCalled()
    return permission.status
  })
  start().finish({ outcome: 'ok' })
  await settle()
  expect(permission.query).toHaveBeenCalledWith({ name })
  expect(permission.query).toHaveBeenCalledTimes(1)
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('production Collector URL uses standard HTTPS 443 without changing site gating', async () => {
  process.env.NEXT_PUBLIC_COLLECTOR_ORIGIN = 'https://collector.mediprisma.tw'
  window.history.replaceState({}, '', '/app/?site=vghtpe')
  start().finish({ outcome: 'ok' })
  await settle()
  expect(fetch).toHaveBeenCalledWith('https://collector.mediprisma.tw/collector/v1/events', expect.objectContaining({ method: 'POST' }))
  jest.mocked(fetch).mockClear()
  window.history.replaceState({}, '', '/app/?site=hmc')
  start().finish({ outcome: 'ok' })
  await settle()
  expect(fetch).not.toHaveBeenCalled()
})

test.each(['granted', 'prompt', 'denied'] as const)('uses the legacy descriptor only when split permissions are unsupported (%s)', async (state) => {
  permission.query.mockRejectedValueOnce(new TypeError('unsupported descriptor')).mockResolvedValue({ state })
  start().finish({ outcome: 'ok' })
  await settle()
  expect(permission.query.mock.calls).toEqual([[{ name: 'loopback-network' }], [{ name: 'local-network-access' }]])
  expect(fetch).toHaveBeenCalledTimes(state === 'granted' ? 1 : 0)
})

test('a split permission denial cannot be overridden by a legacy grant', async () => {
  permission.query.mockResolvedValueOnce({ state: 'denied' }).mockResolvedValue({ state: 'granted' })
  start().finish({ outcome: 'ok' })
  await settle()
  expect(permission.query).toHaveBeenCalledTimes(1)
  expect(fetch).not.toHaveBeenCalled()
})

test('skips do not trigger cooldown or replay; the next newly permitted event resumes automatically', async () => {
  permission.status.state = 'prompt'
  for (let i = 0; i < 4; i++) {
    start().finish({ outcome: 'ok' })
    await settle()
  }
  expect(fetch).not.toHaveBeenCalled()
  expect(collectorStatus().cooling_down).toBe(false)
  permission.status.state = 'granted'
  start().finish({ outcome: 'ok' })
  await settle()
  expect(fetch).toHaveBeenCalledTimes(1)
  permission.status.state = 'denied'
  start().finish({ outcome: 'ok' })
  await settle()
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('revoking permission while credentials are pending prevents the fetch', async () => {
  let resolveToken!: (value: string) => void
  mockGetToken.mockImplementation(() => new Promise<string>(resolve => { resolveToken = resolve }))
  start().finish({ outcome: 'ok' })
  await settle()
  permission.status.state = 'prompt'
  resolveToken(TOKEN)
  await settle()
  expect(fetch).not.toHaveBeenCalled()
  expect(collectorStatus().in_flight).toBe(0)
})

test.each(['navigation', 'pagehide', 'timeout'] as const)('a late permission grant after %s cannot send', async (cause) => {
  let resolvePermission!: (value: { state: PermissionState }) => void
  permission.query.mockImplementation(() => new Promise(resolve => { resolvePermission = resolve }))
  const store = createAiResultStore<{ result: string }>()
  const result = await runGenerationJob({ store, key: 'synthetic-slot', cacheKey: 'synthetic-cache',
    analytics: { surface: 'summary', modelId: 'gpt-5.4-nano' }, produce: async () => ({ result: 'synthetic-success' }) })
  expect(result).toEqual({ result: 'synthetic-success' })
  await settle()
  if (cause === 'navigation') window.history.replaceState({}, '', '/?site=hmc')
  if (cause === 'pagehide') window.dispatchEvent(new Event('pagehide'))
  if (cause === 'timeout') {
    await jest.advanceTimersByTimeAsync(5000)
    expect(collectorStatus().in_flight).toBe(0)
  }
  resolvePermission({ state: 'granted' })
  await settle()
  expect(fetch).not.toHaveBeenCalled()
  expect(mockGetToken).not.toHaveBeenCalled()
  expect(collectorStatus().in_flight).toBe(0)
})

test('moving to app-hmc while keeping site=vghtpe does not suppress the observation', async () => {
  const observation = start()
  window.history.replaceState({}, '', '/app-hmc/?site=vghtpe')
  observation.finish({ outcome: 'ok' })
  await settle()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(body().site).toBe('vghtpe')
})

test('start-site and send-site checks cannot be bypassed by navigation', async () => {
  window.history.replaceState({}, '', '/?site=hmc')
  const otherSite = start()
  window.history.replaceState({}, '', '/?site=vghtpe')
  otherSite.finish({ outcome: 'ok' })
  const observation = start()
  observation.finish({ outcome: 'ok' })
  window.history.replaceState({}, '', '/?site=hmc')
  await settle()
  expect(fetch).not.toHaveBeenCalled()
})

test('exact resource counts and approved model codes leave the browser, once per observation', async () => {

  const observation = beginCollectorObservation({
    feature: 'summary', modelId: 'openai-compatible-custom:SECRET-PROFILE', sampleKind: 'feature', mode: 'structured',
    counts: { resource_count: 8237, med_count: 47, encounter_count: 23, doc_count: 0, obs_count: 8121, report_count: 19 },
    fedCounts: { fed_resource_count: 124, fed_med_count: 4, fed_encounter_count: 11,
      fed_obs_count: 100, fed_report_count: 8, fed_doc_count: 0 }, contextTokens: 90200, contextTrimmed: true,
  })
  observation.finish({ outcome: 'parse_failed', phase: 'parse', responseComplete: true })
  observation.finish({ outcome: 'ok' })
  expect(fetch).not.toHaveBeenCalled() // caller returns before even starting the fetch
  await settle()
  expect(fetch).toHaveBeenCalledTimes(1)
  const payload = body()
  expect(collectorEventV12Schema.safeParse(payload).success).toBe(true)
  expect(payload).toMatchObject({ schema_version: 12, site: 'vghtpe', model: 'custom', provider: 'custom', status: 'error', response_complete: true,
    diagnostics: { loaded: { total: 8237, medications: 47, encounters: 23, documents: 0, observations: 8121, reports: 19 },
      prepared: { total: 124, medications: 4, encounters: 11, observations: 100, reports: 8, documents: 0 },
      context_tokens_bucket: '32001-128000', context_trimmed: true } })
  expect(JSON.stringify(payload)).not.toMatch(/SECRET|90200/)
  expect(fetch).toHaveBeenCalledWith('http://127.0.0.1:8787/collector/v1/events', expect.objectContaining({
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
  }))
  expect(localStorage.length).toBe(1)
  expect(sessionStorage.length).toBe(0)
  expect(JSON.stringify(collectorStatus())).not.toContain(TOKEN)
})

test('unknown counts are absent, not zero; fixed model catalogue is representable', async () => {

  start().finish({ outcome: 'ok' })
  await settle()
  const payload = body()
  expect(payload.diagnostics).not.toHaveProperty('loaded')
  expect(payload.diagnostics).not.toHaveProperty('prepared')
  expect(payload.response_complete).toBeNull()
  for (const model of MODEL_CATALOG) {
    beginCollectorObservation({ feature: 'summary', modelId: model.id, sampleKind: 'feature', mode: 'structured' }).finish({ outcome: 'ok' })
    await settle()
    expect(body().model).toBe(model.provider === 'custom' ? 'custom' : model.id)
    expect(collectorEventV12Schema.safeParse(body()).success).toBe(true)
  }
})

test('the hospital Azure Luna is sent as gpt-6-luna, not unknown', async () => {
  beginCollectorObservation({ feature: 'chat', modelId: 'gpt-6-luna', sampleKind: 'request', mode: 'stream' }).finish({ outcome: 'ok' })
  await settle()
  const payload = body()
  expect(payload).toMatchObject({ model: 'gpt-6-luna', provider: 'openai' })
  expect(collectorEventV12Schema.safeParse(payload).success).toBe(true)
})

test('invalid counts are omitted, never rounded, made positive or coerced from strings', async () => {
  const invalidCounts = { resource_count: Number.MAX_SAFE_INTEGER + 1, encounter_count: -23, med_count: 1.5,
    obs_count: Number.NaN, report_count: Number.POSITIVE_INFINITY, doc_count: '12' } as unknown as Parameters<typeof beginCollectorObservation>[0]['counts']
  beginCollectorObservation({ feature: 'summary', modelId: 'gpt-5.4-nano', sampleKind: 'feature', mode: 'structured',
    counts: invalidCounts }).finish({ outcome: 'ok' })
  await settle()
  expect(body().diagnostics).not.toHaveProperty('loaded')
  for (const value of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '12', '11-50', null]) {
    expect(collectorEventV12Schema.safeParse({ ...body(), diagnostics: { ...body().diagnostics, loaded: { medications: value } } }).success).toBe(false)
  }
})

test('rejects PHI-shaped fields and arbitrary error/feature strings on the wire', async () => {

  start().finish({ outcome: 'error' })
  await settle()
  const payload = body()
  for (const field of ['prompt', 'response', 'patient_id', 'token', 'url', 'error_message']) {
    expect(collectorEventV12Schema.safeParse({ ...payload, [field]: 'SYNTHETIC-SECRET' }).success).toBe(false)
    expect(collectorEventV12Schema.safeParse({ ...payload, diagnostics: { ...payload.diagnostics, [field]: 'SYNTHETIC-SECRET' } }).success).toBe(false)
  }
  expect(collectorEventV12Schema.safeParse({ ...payload, error_class: 'SYNTHETIC-SECRET' }).success).toBe(false)
  expect(collectorFeature('SYNTHETIC-PATIENT-TITLE')).toBe('ai_other')
  expect(collectorFeature('__proto__')).toBe('ai_other')
  expect(collectorError(new Error('SYNTHETIC-SECRET'))).toBe('error')
})

test('a trimmed context reports its size before and after fitting as buckets, and claims no category', async () => {
  const run = (context: Record<string, unknown>) => beginCollectorObservation({ feature: 'summary', modelId: 'gpt-5.4-nano', sampleKind: 'feature', mode: 'structured', ...context }).finish({ outcome: 'ok' })
  run({ contextTokens: 31337, contextTrimmed: true, contextTrim: { originalTokens: 91234, adaptedTokens: 31337 } })
  await settle()
  expect(body().diagnostics).toMatchObject({ context_trimmed: true, context_tokens_bucket: '8001-32000',
    context_trim: { before: '32001-128000', after: '8001-32000', categories: [] } })
  expect(JSON.stringify(body())).not.toMatch(/91234|31337/)
  expect(collectorEventV12Schema.safeParse(body()).success).toBe(true)
  // Sizes without a trimmed context, or a trimmed context without sizes, send nothing extra.
  for (const context of [{ contextTrimmed: false, contextTrim: { originalTokens: 91234, adaptedTokens: 31337 } }, { contextTrimmed: true },
    { contextTrimmed: true, contextTrim: { originalTokens: Number.NaN, adaptedTokens: 31337 } }]) {
    jest.mocked(fetch).mockClear()
    run(context)
    await settle()
    expect(body().diagnostics.context_trim).toBeUndefined()
    expect(collectorEventV12Schema.safeParse(body()).success).toBe(true)
  }
})

test('a request the hospital AI gateway refused reports its fixed code, upstream flag and request ID, and nothing else', async () => {
  const REQUEST_ID = '0990d49f-d1ad-4496-9ef7-c687d37109cc'
  const refused = (code: unknown, headers: Record<string, string> = { 'x-request-id': REQUEST_ID, 'x-upstream-attempted': 'false' }) => Object.assign(new Error('SYNTHETIC-SECRET'), {
    name: 'AI_APICallError', statusCode: 429, responseHeaders: headers, responseBody: JSON.stringify({ error: { code, message: 'SYNTHETIC-SECRET' } }) })
  expect(collectorGatewayFailure(refused('rate_limited'), 'gpt-6-luna')).toEqual({ gateway_error_code: 'rate_limited', upstream_attempted: false, gateway_request_id: REQUEST_ID })
  expect(collectorGatewayFailure(Object.assign(new Error('retry'), { lastError: refused('monthly_budget_exhausted') }), 'gpt-6-luna')).toMatchObject({ gateway_error_code: 'monthly_budget_exhausted' })
  // The gateway could not reach the model at all (seen in the hospital on 2026-11-26 as HTTP 502 in under a second).
  expect(collectorGatewayFailure(refused('provider_unavailable', { 'x-request-id': REQUEST_ID, 'x-upstream-attempted': 'true' }), 'gpt-6-luna'))
    .toEqual({ gateway_error_code: 'provider_unavailable', upstream_attempted: true, gateway_request_id: REQUEST_ID })
  expect(collectorGatewayFailure(refused('unsupported_api_for_model'), 'gpt-6-luna')).toMatchObject({ gateway_error_code: 'unsupported_api_for_model' })
  // A code outside the contract's list is 'other'; malformed headers are left out rather than sent.
  expect(collectorGatewayFailure(refused('SYNTHETIC-SECRET', { 'x-request-id': 'SYNTHETIC-SECRET', 'x-upstream-attempted': 'maybe' }), 'gpt-6-luna')).toEqual({ gateway_error_code: 'other' })
  expect(collectorGatewayFailure(refused('provider_error', { 'x-upstream-attempted': 'true' }), 'gpt-6-luna')).toEqual({ gateway_error_code: 'provider_error', upstream_attempted: true })
  // Other models, non-JSON bodies without headers, and failures without an HTTP response report nothing.
  expect(collectorGatewayFailure(refused('rate_limited'), 'tvghbrain3.5')).toBeUndefined()
  expect(collectorGatewayFailure(Object.assign(new Error('x'), { statusCode: 502, responseBody: '<html>SYNTHETIC-SECRET</html>' }), 'gpt-6-luna')).toBeUndefined()
  for (const error of [new TypeError('Failed to fetch'), new Error('請先登入'), null, 'SYNTHETIC-SECRET']) expect(collectorGatewayFailure(error, 'gpt-6-luna')).toBeUndefined()

  const error = refused('rate_limited')
  beginCollectorObservation({ feature: 'summary', modelId: 'gpt-6-luna', sampleKind: 'request', mode: 'stream' })
    .finish({ outcome: collectorError(error), phase: 'stream', responseComplete: false, httpStatus: collectorHttpStatus(error), gateway: collectorGatewayFailure(error, 'gpt-6-luna') })
  await settle()
  expect(body()).toMatchObject({ schema_version: 12, status: 'error', diagnostics: { http_status: 429, gateway_error_code: 'rate_limited', upstream_attempted: false, gateway_request_id: REQUEST_ID } })
  expect(JSON.stringify(body())).not.toContain('SYNTHETIC-SECRET')
  expect(collectorEventV12Schema.safeParse(body()).success).toBe(true)
  // A completed request never carries a gateway failure, so a stray one cannot cost the event.
  jest.mocked(fetch).mockClear()
  beginCollectorObservation({ feature: 'summary', modelId: 'gpt-6-luna', sampleKind: 'request', mode: 'stream' })
    .finish({ outcome: 'ok', phase: 'stream', responseComplete: true, gateway: { gateway_error_code: 'rate_limited' } })
  await settle()
  expect(body().status).toBe('completed')
  expect(body().diagnostics.gateway_error_code).toBeUndefined()
})

test('an operation keeps the gateway failure of each request in its request details', async () => {
  const operation = start()
  operation.operation!.observeRequest({ feature: 'summary', modelId: 'gpt-6-luna', sampleKind: 'request', mode: 'stream' })
    .finish({ outcome: 'error', phase: 'stream', responseComplete: false, httpStatus: 503, gateway: { gateway_error_code: 'budget_unavailable', upstream_attempted: false } })
  operation.finish({ outcome: 'error' })
  await settle()
  const sent = jest.mocked(fetch).mock.calls.map(call => JSON.parse(call[1]!.body as string)).find(event => event.sample_kind === 'feature')
  expect(sent.diagnostics.requests.details[0]).toMatchObject({ status: 'error', http_status: 503, gateway_error_code: 'budget_unavailable', upstream_attempted: false })
  expect(collectorEventV12Schema.safeParse(sent).success).toBe(true)
})

test('a failed AI request reports the HTTP status the service answered with and nothing else from the error', async () => {
  const apiCall = Object.assign(new Error('SYNTHETIC-SECRET'), { name: 'AI_APICallError', statusCode: 429, responseBody: '{"error":{"code":"SYNTHETIC-SECRET"}}' })
  expect(collectorHttpStatus(apiCall)).toBe(429)
  expect(collectorHttpStatus(Object.assign(new Error('retry'), { lastError: apiCall, errors: [apiCall] }))).toBe(429)
  expect(collectorHttpStatus(new Error('wrapped', { cause: Object.assign(new Error('x'), { statusCode: 503 }) }))).toBe(503)
  // The query path throws our own AiError, which keeps the status in its context.
  expect(collectorHttpStatus(new AiError('SYNTHETIC-SECRET', AiErrorCode.RATE_LIMIT_EXCEEDED, { modelId: 'gpt-6-luna', status: 429 }))).toBe(429)
  expect(collectorHttpStatus(new Error('wrapped', { cause: new AiError('x', AiErrorCode.NETWORK_ERROR, { modelId: 'tvghbrain3.5', status: 502 }) }))).toBe(502)
  // No HTTP response (network failure, missing sign-in) and malformed values report nothing.
  for (const error of [new TypeError('Failed to fetch'), new Error('請先登入'), null, 'SYNTHETIC-SECRET',
    new AiError('no response', AiErrorCode.NETWORK_ERROR, { modelId: 'gpt-6-luna' }), { context: { status: '429' } }, { context: null },
    { statusCode: '429' }, { statusCode: 42 }, { statusCode: 600 }, { statusCode: 429.5 }]) {
    expect(collectorHttpStatus(error)).toBeUndefined()
  }
  const cyclic: { cause?: unknown } = {}
  cyclic.cause = cyclic
  expect(collectorHttpStatus(cyclic)).toBeUndefined()

  beginCollectorObservation({ feature: 'summary', modelId: 'gpt-6-luna', sampleKind: 'request', mode: 'stream' })
    .finish({ outcome: collectorError(apiCall), phase: 'stream', responseComplete: false, httpStatus: collectorHttpStatus(apiCall) })
  await settle()
  expect(body()).toMatchObject({ status: 'error', error_class: 'rate_limited', diagnostics: { http_status: 429 } })
  expect(JSON.stringify(body())).not.toContain('SYNTHETIC-SECRET')
  expect(collectorEventV12Schema.safeParse(body()).success).toBe(true)
})

test('a failed AI request is classified by what the service answered or by the connection failing', async () => {
  const apiCall = (statusCode: number) => Object.assign(new Error('SYNTHETIC-SECRET'), { name: 'AI_APICallError', statusCode })
  expect(collectorError(apiCall(401))).toBe('authentication')
  expect(collectorError(apiCall(403))).toBe('authentication')
  expect(collectorError(apiCall(429))).toBe('rate_limited')
  expect(collectorError(apiCall(500))).toBe('upstream')
  expect(collectorError(apiCall(400))).toBe('upstream')
  expect(collectorError(Object.assign(new Error('retry'), { lastError: apiCall(503), errors: [apiCall(503)] }))).toBe('upstream')
  // The query path's own AiError: 5xx keeps NETWORK_ERROR as its code but has an HTTP answer, so it is the AI service.
  expect(collectorError(new AiError('x', AiErrorCode.NETWORK_ERROR, { modelId: 'tvghbrain3.5', status: 502 }))).toBe('upstream')
  expect(collectorError(new AiError('x', AiErrorCode.API_KEY_INVALID, { modelId: 'tvghbrain3.5' }))).toBe('authentication')
  expect(collectorError(new AiError('x', AiErrorCode.RATE_LIMIT_EXCEEDED, { modelId: 'tvghbrain3.5' }))).toBe('rate_limited')
  // No HTTP response: the browser could not reach the service, directly or wrapped by the AI SDK.
  for (const error of [new TypeError('Failed to fetch'), new TypeError('Load failed'),
    Object.assign(new Error('Cannot connect to API'), { name: 'AI_APICallError', cause: new TypeError('Failed to fetch') }),
    new AiError('x', AiErrorCode.CONNECTION_INTERRUPTED, { modelId: 'tvghbrain3.5' }),
    new AiError('x', AiErrorCode.NETWORK_ERROR, { modelId: 'gpt-6-luna' })]) {
    expect(collectorError(error)).toBe('network')
  }
  // A caller that read the response passes its status: a parse TypeError after a 200 is not the connection.
  expect(collectorError(new TypeError("Cannot read properties of undefined (reading 'trim')"), 200)).toBe('error')
  expect(collectorError(new Error('API request failed with status 429'), 429)).toBe('rate_limited')
  expect(collectorError(new Error('API request failed with status 503'), 503)).toBe('upstream')
  // Gemini's query path keeps the status in context without changing its message.
  expect(collectorError(Object.assign(new Error('Service Unavailable'), { context: { status: 503 } }))).toBe('upstream')
  // The shared outcome still wins, and what cannot be told apart stays 'error'.
  expect(collectorError(Object.assign(new Error('x'), { name: 'AbortError' }))).toBe('aborted')
  expect(collectorError(new AiError('x', AiErrorCode.TIMEOUT))).toBe('timeout')
  for (const error of [new Error('請先登入'), null, 'SYNTHETIC-SECRET', new AiError('x', AiErrorCode.OUTPUT_TRUNCATED)]) expect(collectorError(error)).toBe('error')

  const failure = new TypeError('Failed to fetch')
  beginCollectorObservation({ feature: 'insights', modelId: 'tvghbrain3.5', sampleKind: 'request', mode: 'query' })
    .finish({ outcome: collectorError(failure), phase: 'request', responseComplete: false, httpStatus: collectorHttpStatus(failure) })
  await settle()
  expect(body()).toMatchObject({ status: 'error', error_class: 'network' })
  expect(collectorEventV12Schema.safeParse(body()).success).toBe(true)
})

test('collector failure cannot change clinical success, cache update or loading state', async () => {

  jest.mocked(fetch).mockRejectedValue(new Error('offline'))
  const store = createAiResultStore<{ result: string }>()
  const result = await runGenerationJob({ store, key: 'synthetic-slot', cacheKey: 'synthetic-cache',
    analytics: { surface: 'summary', modelId: 'gpt-5.4-nano' }, produce: async () => ({ result: 'synthetic-success' }) })
  expect(result).toEqual({ result: 'synthetic-success' })
  expect(store.getState().running['synthetic-slot']).toBe(false)
  expect(store.getState().errors['synthetic-slot']).toBeFalsy()
  await settle()
  expect(fetch).toHaveBeenCalledTimes(1)
})

test.each([[0, 6], [3, 3], [6, 0], [1, 0]])('summary terminal event measures %i/%i without discarding partial results', async (succeeded, failed) => {
  const store = createAiResultStore<{ cardErrors?: object; completedCardIds: string[] }>()
  const parsed = { cardErrors: failed ? { safety: 'SYNTHETIC-SECRET' } : undefined, completedCardIds: ['synthetic-card'] }
  const result = await runGenerationJob({
    store, key: 'summary', cacheKey: 'synthetic-summary',
    analytics: { surface: 'summary', modelId: 'gpt-5.4-nano' },
    produce: async (measure) => {
      measure({ outcome: failed ? 'parse_failed' : 'ok', summaryCards: { succeeded, failed } })
      return parsed
    },
  })
  await settle()
  expect(result).toBe(parsed)
  expect(store.getState().byKey.summary).toBe(parsed)
  expect(store.getState().errors.summary).toBeNull()
  expect(store.getState().running.summary).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(body()).toMatchObject({
    schema_version: 12, sample_kind: 'feature', status: failed ? 'error' : 'completed',
    error_class: failed ? 'parse_failed' : null,
    diagnostics: { summary_cards: { succeeded, failed }, phase: failed ? 'parse' : 'unknown' },
  })
  expect(JSON.stringify(body())).not.toMatch(/SYNTHETIC-SECRET|synthetic-card|cardErrors/)
})

test.each(['cancelled', 'superseded', 'thrown'] as const)('a %s run overrides pending card measurements', async (kind) => {
  const store = createAiResultStore<object>()
  let commit = true
  const result = await runGenerationJob({
    store, key: 'summary', cacheKey: 'synthetic-summary',
    analytics: { surface: 'summary', modelId: 'gpt-5.4-nano' }, shouldCommit: () => commit,
    produce: async (measure) => {
      measure({ outcome: 'ok', summaryCards: { succeeded: 6, failed: 0 } })
      if (kind === 'thrown') throw new Error('SYNTHETIC-SECRET')
      if (kind === 'superseded') store.setState({ bundleRevision: 1 })
      else commit = false
      return {}
    },
  })
  await settle()
  expect(result).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(body().status).toBe(kind === 'thrown' ? 'error' : 'aborted')
  expect(body().diagnostics).not.toHaveProperty('summary_cards')
  expect(store.getState().byKey.summary).toBeUndefined()
})

const SYNTHETIC_RUN = '10000000-0000-4000-8000-0000000000aa'
test.each(['ok', 'parse_failed', 'aborted'] as const)('a summary operation names its diagnostic run as v8 (%s)', async (kind) => {
  const store = createAiResultStore<object>()
  let commit = true
  await runGenerationJob({
    store, key: 'summary', cacheKey: 'synthetic-summary',
    analytics: { surface: 'summary', modelId: 'gpt-5.4-nano' }, shouldCommit: () => commit,
    produce: async (measure, identifySummaryRun) => {
      identifySummaryRun(SYNTHETIC_RUN)
      if (kind === 'parse_failed') return null
      if (kind === 'aborted') { commit = false; return {} }
      measure({ outcome: 'ok', summaryCards: { succeeded: 6, failed: 0 } })
      return {}
    },
  })
  await settle()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(body()).toMatchObject({ schema_version: 12, feature: 'summary', sample_kind: 'feature', diagnostics: { summary_run_id: SYNTHETIC_RUN } })
  expect(collectorEventV12Schema.safeParse(body()).success).toBe(true)
})

test('operations without a run, and non-summary features, are v6 operation events without summary_run_id', async () => {
  const store = createAiResultStore<object>()
  await runGenerationJob({ store, key: 'summary', cacheKey: 'synthetic-summary',
    analytics: { surface: 'summary', modelId: 'gpt-5.4-nano' }, produce: async () => ({}) })
  await settle()
  expect(body().schema_version).toBe(12)
  expect(body().diagnostics).not.toHaveProperty('summary_run_id')
  await runGenerationJob({ store, key: 'insights', cacheKey: 'synthetic-insights',
    analytics: { surface: 'insights', modelId: 'gpt-5.4-nano' },
    produce: async (_measure, identifySummaryRun) => { identifySummaryRun(SYNTHETIC_RUN); return {} } })
  await settle()
  expect(body()).toMatchObject({ schema_version: 12, feature: 'insights' })
  expect(body().diagnostics).not.toHaveProperty('summary_run_id')
})

test('5-second timeout, bounded concurrency and automatic recovery without eight-hour expiry', async () => {

  jest.mocked(fetch).mockImplementation((_url, options) => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new Error('timeout')), { once: true })
  }))
  for (let i = 0; i < 20; i++) beginCollectorObservation({feature:'chat', modelId:'gpt-5.4-nano',sampleKind:'request',mode:'stream'}).finish({ outcome: 'ok' })
  await settle()
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(collectorStatus().in_flight).toBe(2)
  await jest.advanceTimersByTimeAsync(5000)
  expect(collectorStatus().in_flight).toBe(0)
  beginCollectorObservation({feature:'chat', modelId:'gpt-5.4-nano',sampleKind:'request',mode:'stream'}).finish({ outcome: 'ok' })
  await settle()
  await jest.advanceTimersByTimeAsync(5000)
  expect(collectorStatus().cooling_down).toBe(true)
  beginCollectorObservation({feature:'chat', modelId:'gpt-5.4-nano',sampleKind:'request',mode:'stream'}).finish({ outcome: 'ok' })
  await settle()
  expect(fetch).toHaveBeenCalledTimes(3)
  await jest.advanceTimersByTimeAsync(60_000)
  expect(collectorStatus().cooling_down).toBe(false)
  await jest.advanceTimersByTimeAsync(8 * 60 * 60 * 1000)
  expect(collectorStatus().enabled).toBe(true)
  jest.mocked(fetch).mockResolvedValue({ status: 201 } as Response)
  beginCollectorObservation({feature:'chat', modelId:'gpt-5.4-nano',sampleKind:'request',mode:'stream'}).finish({ outcome: 'ok' })
  await settle()
  expect(fetch).toHaveBeenCalledTimes(4)
})

test.each([401, 403])('credential rejection %i does not require manual reactivation', async (status) => {

  jest.mocked(fetch).mockResolvedValue({ status } as Response)
  beginCollectorObservation({feature:'chat', modelId:'gpt-5.4-nano',sampleKind:'request',mode:'stream'}).finish({ outcome: 'ok' })
  await settle()
  expect(collectorStatus().enabled).toBe(true)
  jest.mocked(fetch).mockResolvedValue({ status: 201 } as Response)
  beginCollectorObservation({feature:'chat', modelId:'gpt-5.4-nano',sampleKind:'request',mode:'stream'}).finish({ outcome: 'ok' })
  await settle()
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('old observations cannot send after pagehide', async () => {

  const old = start()
  cancelCollectorRequests()
  old.finish({ outcome: 'ok' })
  const current = start()
  window.dispatchEvent(new Event('pagehide'))
  current.finish({ outcome: 'ok' })
  await settle()
  expect(fetch).not.toHaveBeenCalled()
})

test.each(['http://private.invalid', 'https://collector.invalid/path', 'https://u:p@collector.invalid', 'https://collector.invalid/?token=secret'])('rejects unsafe deployment origin %s', (origin) => {
  process.env.NEXT_PUBLIC_COLLECTOR_ORIGIN = origin
  expect(collectorStatus().enabled).toBe(false)
  start().finish({ outcome: 'ok' })
  expect(fetch).not.toHaveBeenCalled()
})

test('automatic collection uses a persistent browser ID, never storing credentials or self-reported identity', async () => {
  start().finish({ outcome: 'ok' })
  await settle()
  const first = body()
  start().finish({ outcome: 'ok' })
  await settle()
  expect(body().browser_id).toBe(first.browser_id)
  expect(body().browser_id_scope).toBe('persistent')
  expect(JSON.stringify(localStorage)).not.toContain(TOKEN)
  for (const key of ['user_id', 'email', 'source_ip', 'room', 'receipt']) {
    expect(body()).not.toHaveProperty(key)
    expect(collectorEventV12Schema.safeParse({ ...body(), [key]: 'spoofed' }).success).toBe(false)
  }
  localStorage.clear()
  start().finish({ outcome: 'ok' })
  await settle()
  expect(body().browser_id).not.toBe(first.browser_id)
})

test('storage restrictions fall back to a page-scoped random ID', async () => {
  const blocked = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
  try {
    start().finish({ outcome: 'ok' })
    await settle()
    expect(body().browser_id_scope).toBe('page')
  } finally { blocked.mockRestore() }
})

test('missing or stalled Firebase credentials drop only telemetry and release capacity', async () => {
  mockGetToken.mockResolvedValue(null)
  start().finish({ outcome: 'ok' })
  await settle()
  expect(fetch).not.toHaveBeenCalled()
  mockGetToken.mockImplementation(() => new Promise(() => {}))
  start().finish({ outcome: 'ok' })
  await settle()
  await jest.advanceTimersByTimeAsync(5000)
  expect(collectorStatus().in_flight).toBe(0)
  expect(fetch).not.toHaveBeenCalled()
})

test('navigation during asynchronous credential retrieval prevents transmission', async () => {
  let resolveToken!: (value: string) => void
  mockGetToken.mockImplementation(() => new Promise<string>(resolve => { resolveToken = resolve }))
  start().finish({ outcome: 'ok' })
  await settle()
  window.history.replaceState({}, '', '/?site=hmc')
  resolveToken(TOKEN)
  await settle()
  expect(fetch).not.toHaveBeenCalled()
})

test('queues concurrent v7 attempts and sends completed-but-unparseable responses', async () => {
  const releases: Array<() => void> = []
  jest.mocked(fetch).mockImplementation(() => new Promise(resolve => releases.push(() => resolve({status:201} as Response))))
  for (let attempt = 1; attempt <= 4; attempt++) beginCollectorObservation({feature:'summary', modelId:'custom', sampleKind:'request', mode:'stream'}).finish({
    outcome:'parse_failed', responseComplete:true, phase:'parse', summaryAttempt:{
      run_id:'10000000-0000-4000-8000-000000000001', request_id:'20000000-0000-4000-8000-'+String(attempt).padStart(12,'0'),
      attempt, lane:'full', output_chars:12, last_chunk_ms:0, parse_state:'invalid',
    },
  })
  start().finish({outcome:'parse_failed',summaryCards:{succeeded:2,failed:2}})
  await settle()
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(collectorStatus().queued).toBe(3)
  releases.splice(0).forEach(release => release()); await settle()
  expect(fetch).toHaveBeenCalledTimes(4)
  expect(collectorStatus().queued).toBe(1)
  releases.splice(0).forEach(release => release()); await settle()
  expect(fetch).toHaveBeenCalledTimes(5)
  expect(collectorStatus().queued).toBe(0)
  const sent = jest.mocked(fetch).mock.calls.map(call => JSON.parse(String(call[1]?.body)))
  expect(sent.slice(0,4).map(e => e.diagnostics.summary_attempt.attempt)).toEqual([1,2,3,4])
  expect(sent.slice(0,4).every(e => e.response_complete === true && e.error_class === 'parse_failed')).toBe(true)
  expect(sent[4].diagnostics.summary_cards).toEqual({succeeded:2,failed:2})
  releases.splice(0).forEach(release => release()); await settle()
})

test('captures the active Bundle version at operation start and omits it after clearing', async () => {
 const bundle=(code:string)=>({meta:{tag:[{system:'https://cloud-wildcatch.invalid/fhir/CodeSystem/extension-version',code}]}})
 rememberLocalBundleVersion(bundle('0.15.17'))
 const observation=start()
 rememberLocalBundleVersion(bundle('0.15.18'))
 observation.finish({outcome:'ok'})
 await settle()
 expect(body().medcloud_extension_version).toBe('0.15.17')
 start().finish({outcome:'ok'});await settle()
 expect(body().medcloud_extension_version).toBe('0.15.18')
 rememberLocalBundleVersion(null)
 start().finish({outcome:'ok'});await settle()
 expect(body()).not.toHaveProperty('medcloud_extension_version')
 rememberLocalBundleVersion(bundle('patient text'))
 start().finish({outcome:'ok'});await settle()
 expect(body()).not.toHaveProperty('medcloud_extension_version')
})

test('the intranet Azure Luna keeps its name when the service reports a dated revision or nothing at all', async () => {
  const run = async (reported?: string) => {
    beginCollectorObservation({ feature: 'chat', modelId: 'gpt-6-luna', provider: 'openai', sampleKind: 'request', mode: 'stream' })
      .finish({ outcome: 'ok', ...(reported ? { modelId: reported, modelSource: 'reported' as const } : {}) })
    await settle()
    expect(collectorEventV12Schema.safeParse(body()).success).toBe(true)
    return body()
  }
  expect(await run()).toMatchObject({ model: 'gpt-6-luna', provider: 'openai', model_source: 'configured' })
  expect(await run('gpt-6-luna')).toMatchObject({ model: 'gpt-6-luna', model_source: 'reported' })
  expect(await run('gpt-6-luna-2026-10-01')).toMatchObject({ model: 'gpt-6-luna', model_source: 'reported' })
  // A different model than the one selected is still reported as what it is.
  expect(await run('gpt-6.1-terra')).toMatchObject({ model: 'gpt-6.1-terra', model_source: 'reported' })
  // D089: a reported name outside the contract list is sent as reported when it fits the format.
  expect(await run('synthetic-other-model')).toMatchObject({ model: 'synthetic-other-model', model_source: 'reported' })
  expect(await run('synthetic other model')).toMatchObject({ model: 'unknown', model_source: 'reported' })
})
