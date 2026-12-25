import { sendSummaryFailureReport, sendSummaryFeedbackReport } from '@/src/infrastructure/telemetry/ai-failure-report'
import { postSummaryRatingEvent, sendSummaryRatingEvent, summaryRatingEvent } from '@/src/infrastructure/telemetry/collector'
import { aiReportSchema, summaryRatingEventSchema } from '@/src/shared/contracts/collector-event'
import { buildSummaryReport } from '@/src/shared/utils/summary-diagnostics'
import type { AiExecutionDiagnosticRecord } from '@/src/shared/utils/ai-execution-diagnostics'
import { mockCollectorPermission } from '../../helpers/collector-permissions'

const TOKEN = 'synthetic-token-'.repeat(4)
const mockGetToken = jest.fn()
jest.mock('@/src/infrastructure/telemetry/collector-auth', () => ({
  captureCollectorAuth: jest.fn(async () => ({ getToken: mockGetToken })),
}))

const RUN = '11111111-1111-4111-8111-111111111111'
const OTHER_RUN = '22222222-2222-4222-8222-222222222222'
// Synthetic only.
const record = (runId: string, attempt: number, prompt: string): AiExecutionDiagnosticRecord => ({
  version: 1, id: `r${attempt}`, feature: 'medical-summary', operationKey: 'op', transport: 'stream',
  modelName: 'synthetic', modelId: 'synthetic', timestamp: new Date().toISOString(),
  prompt, inputData: null, outputData: `OUTPUT-${attempt}`, hasError: true, errorMessage: 'x', status: 'error',
  outcome: 'timeout',
  technical: { run_id: runId, request_id: crypto.randomUUID(), attempt, lane: 'full', output_chars: 8, last_chunk_ms: 10, parse_state: 'incomplete' },
})
const records = [record(OTHER_RUN, 1, 'EARLIER-RUN'), record(RUN, 1, 'PROMPT-1'), record(RUN, 2, 'PROMPT-2')]
const settle = async () => { for (let i = 0; i < 24; i++) await Promise.resolve() }
let permission: ReturnType<typeof mockCollectorPermission>

beforeEach(() => {
  permission = mockCollectorPermission()
  mockGetToken.mockReset().mockResolvedValue(TOKEN)
  jest.mocked(fetch).mockReset().mockResolvedValue({ status: 201 } as Response)
  window.history.replaceState({}, '', '/app/?site=vghtpe')
  delete process.env.NEXT_PUBLIC_COLLECTOR_ORIGIN
})
afterEach(() => permission.restore())

test.each(['/app/?site=vghtpe', '/app-hmc/?site=vghtpe'])('%s sends the failed run, and only that run, as an automatic report', async (url) => {
  window.history.replaceState({}, '', url)
  sendSummaryFailureReport(records, RUN)
  await settle()
  expect(fetch).toHaveBeenCalledTimes(1)
  const [endpoint, init] = jest.mocked(fetch).mock.calls[0]
  expect(endpoint).toBe('http://127.0.0.1:8787/collector/v1/ai-reports')
  expect(init).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer' })
  expect((init!.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`)
  const report = aiReportSchema.parse(JSON.parse(init!.body as string))
  expect(report.source).toBe('auto_failure')
  expect(report.executions.map(e => [e.prompt, e.output])).toEqual([['PROMPT-1', 'OUTPUT-1'], ['PROMPT-2', 'OUTPUT-2']])
})

test('sends nothing off the 北榮 entry, without network permission or sign-in, or with no record of the run', async () => {
  window.history.replaceState({}, '', '/app/')
  sendSummaryFailureReport(records, RUN)
  window.history.replaceState({}, '', '/app-hmc/?site=other')
  sendSummaryFailureReport(records, RUN)
  window.history.replaceState({}, '', '/app/?site=vghtpe')
  sendSummaryFailureReport(records, undefined)
  sendSummaryFailureReport(records, '33333333-3333-4333-8333-333333333333')
  permission.status.state = 'prompt'
  sendSummaryFailureReport(records, RUN)
  await settle()
  permission.status.state = 'granted'
  mockGetToken.mockResolvedValue(null)
  sendSummaryFailureReport(records, RUN)
  await settle()
  expect(fetch).not.toHaveBeenCalled()
})

const FEEDBACK = { rating: 'down' as const, reasons: ['omission' as const, 'verbose' as const], note: 'SYNTHETIC NOTE' }

test('a sent thumbs-down reports the rated run, and only that run, as user feedback', async () => {
  await expect(sendSummaryFeedbackReport(records, RUN, FEEDBACK)).resolves.toBe(true)
  expect(fetch).toHaveBeenCalledTimes(1)
  const [endpoint, init] = jest.mocked(fetch).mock.calls[0]
  expect(endpoint).toBe('http://127.0.0.1:8787/collector/v1/ai-reports')
  expect((init!.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`)
  const report = aiReportSchema.parse(JSON.parse(init!.body as string))
  expect(report.source).toBe('user_feedback')
  expect(report.feedback).toEqual(FEEDBACK)
  expect(report.executions.map(e => e.technical.run_id)).toEqual([RUN, RUN])
  expect(init!.body).not.toContain('EARLIER-RUN')
})

test('a thumbs-down report resolves false whenever it was not accepted', async () => {
  await expect(sendSummaryFeedbackReport(records, '33333333-3333-4333-8333-333333333333', FEEDBACK)).resolves.toBe(false)
  await expect(sendSummaryFeedbackReport(records, undefined, FEEDBACK)).resolves.toBe(false)
  permission.status.state = 'prompt'
  await expect(sendSummaryFeedbackReport(records, RUN, FEEDBACK)).resolves.toBe(false)
  permission.status.state = 'granted'
  mockGetToken.mockResolvedValueOnce(null)
  await expect(sendSummaryFeedbackReport(records, RUN, FEEDBACK)).resolves.toBe(false)
  expect(fetch).not.toHaveBeenCalled()
  jest.mocked(fetch).mockResolvedValueOnce({ status: 400 } as Response)
  await expect(sendSummaryFeedbackReport(records, RUN, FEEDBACK)).resolves.toBe(false)
  jest.mocked(fetch).mockRejectedValueOnce(new Error('offline'))
  await expect(sendSummaryFeedbackReport(records, RUN, FEEDBACK)).resolves.toBe(false)
  window.history.replaceState({}, '', '/app/')
  await expect(sendSummaryFeedbackReport(records, RUN, FEEDBACK)).resolves.toBe(false)
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('feedback travels with a user_feedback report only', () => {
  const base = JSON.parse(buildSummaryReport([records[1]]))
  expect(aiReportSchema.safeParse({ ...base, source: 'user_feedback' }).success).toBe(false)
  expect(aiReportSchema.safeParse({ ...base, source: 'manual', feedback: FEEDBACK }).success).toBe(false)
  expect(aiReportSchema.safeParse({ ...base, source: 'user_feedback', feedback: { ...FEEDBACK, reasons: ['other', 'other'] } }).success).toBe(false)
  expect(aiReportSchema.safeParse({ ...base, source: 'user_feedback', feedback: { ...FEEDBACK, note: 'x'.repeat(201) } }).success).toBe(false)
  expect(aiReportSchema.safeParse({ ...base, source: 'user_feedback', feedback: { rating: 'down', reasons: [] } }).success).toBe(true)
})

test('a rating event carries the run ID and rating only', async () => {
  sendSummaryRatingEvent('up', RUN)
  await settle()
  expect(fetch).toHaveBeenCalledTimes(1)
  const [endpoint, init] = jest.mocked(fetch).mock.calls[0]
  expect(endpoint).toBe('http://127.0.0.1:8787/collector/v1/events')
  const event = summaryRatingEventSchema.parse(JSON.parse(init!.body as string))
  expect(event).toMatchObject({ event: 'summary_rating', rating: 'up', run_id: RUN, site: 'vghtpe', app_surface: 'app' })
  expect(init!.body).not.toContain('PROMPT')
  window.history.replaceState({}, '', '/app/')
  sendSummaryRatingEvent('down', RUN)
  await settle()
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('a withdrawal is a rating event with rating none for the same run', async () => {
  jest.mocked(fetch).mockResolvedValueOnce({ status: 200 } as Response)
  const event = summaryRatingEvent('none', RUN)!
  await expect(postSummaryRatingEvent(event)).resolves.toBe(true)
  const body = JSON.parse(jest.mocked(fetch).mock.calls[0][1]!.body as string)
  expect(summaryRatingEventSchema.parse(body)).toMatchObject({ event: 'summary_rating', rating: 'none', run_id: RUN })
})

test('a rating event built once is resent unchanged, and reports whether the Collector accepted it', async () => {
  const event = summaryRatingEvent('down', RUN)!
  jest.mocked(fetch).mockResolvedValueOnce({ status: 503 } as Response).mockResolvedValueOnce({ status: 200 } as Response)
  await expect(postSummaryRatingEvent(event)).resolves.toBe(false)
  await expect(postSummaryRatingEvent(event)).resolves.toBe(true)
  const [first, second] = jest.mocked(fetch).mock.calls.map(([, init]) => init!.body)
  expect(second).toBe(first)
  expect(summaryRatingEventSchema.parse(JSON.parse(first as string))).toMatchObject({ rating: 'down', run_id: RUN, event_id: event.event_id })
  jest.mocked(fetch).mockRejectedValueOnce(new Error('offline'))
  await expect(postSummaryRatingEvent(event)).resolves.toBe(false)
  window.history.replaceState({}, '', '/app/')
  expect(summaryRatingEvent('down', RUN)).toBeNull()
  await expect(postSummaryRatingEvent(event)).resolves.toBe(false)
  expect(fetch).toHaveBeenCalledTimes(3)
})

test('a failed send is dropped quietly', async () => {
  jest.mocked(fetch).mockRejectedValue(new Error('offline'))
  expect(() => sendSummaryFailureReport(records, RUN)).not.toThrow()
  await settle()
  expect(fetch).toHaveBeenCalledTimes(1)
})
