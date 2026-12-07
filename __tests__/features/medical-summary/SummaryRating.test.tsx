import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { SummaryRating, cleanFeedbackNote } from '@/features/medical-summary/components/SummaryRating'
import type { AiExecutionDiagnosticRecord } from '@/src/shared/utils/ai-execution-diagnostics'

const mockSendReport = jest.fn()
const mockSendEvent = jest.fn()
const mockBuildEvent = jest.fn()
const mockPostEvent = jest.fn()
let mockSite = true
jest.mock('@/src/application/telemetry/summary-report', () => ({
  isCollectorSite: () => mockSite,
  sendSummaryFeedbackReport: (...args: unknown[]) => mockSendReport(...args),
  sendSummaryRatingEvent: (...args: unknown[]) => mockSendEvent(...args),
  summaryRatingEvent: (...args: unknown[]) => mockBuildEvent(...args),
  postSummaryRatingEvent: (...args: unknown[]) => mockPostEvent(...args),
}))
jest.mock('@/src/application/providers/language.provider', () => ({
  useLanguage: () => ({ t: jest.requireActual('@/src/shared/i18n/locales/zh-TW').zhTW, locale: 'zh-TW' }),
}))

const RUN = '11111111-1111-4111-8111-111111111111'
const NEXT_RUN = '22222222-2222-4222-8222-222222222222'
// Synthetic only.
const records = [{ id: 'r1', technical: { run_id: RUN } }] as unknown as AiExecutionDiagnosticRecord[]
const up = () => screen.getByRole('button', { name: '這份摘要有幫助' })
const down = () => screen.getByRole('button', { name: '這份摘要有問題' })

beforeEach(() => {
  mockSite = true
  mockSendReport.mockReset().mockResolvedValue(true)
  mockSendEvent.mockReset()
  let id = 0
  mockBuildEvent.mockReset().mockImplementation((rating: string, run: string) => ({ event_id: `event-${++id}`, rating, run_id: run }))
  mockPostEvent.mockReset().mockResolvedValue(true)
})

it('is absent off the collector site', () => {
  mockSite = false
  render(<SummaryRating runId={RUN} records={records} />)
  expect(screen.queryByRole('button', { name: '這份摘要有幫助' })).not.toBeInTheDocument()
})

it('a thumbs-up selects without a panel, sends only a rating event, and a second press clears it', () => {
  render(<SummaryRating runId={RUN} records={records} />)
  fireEvent.click(up())
  expect(up()).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(mockSendEvent).toHaveBeenCalledWith('up', RUN)
  expect(mockSendReport).not.toHaveBeenCalled()
  fireEvent.click(up())
  expect(up()).toHaveAttribute('aria-pressed', 'false')
  expect(mockSendEvent).toHaveBeenCalledTimes(1)
})

it('cancelling the thumbs-down panel withdraws the rating and sends nothing', async () => {
  render(<SummaryRating runId={RUN} records={records} />)
  fireEvent.click(down())
  expect(await screen.findByRole('dialog', { name: '哪裡有問題？' })).toBeVisible()
  expect(down()).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByRole('button', { name: '寫了病歷沒有的內容' }))
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(down()).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(down())
  fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(down()).toHaveAttribute('aria-pressed', 'false')
  expect(mockSendReport).not.toHaveBeenCalled()
  expect(mockSendEvent).not.toHaveBeenCalled()
  expect(mockPostEvent).not.toHaveBeenCalled()
})

it('sends the chosen problem types (several, in a fixed order, once each) and the note with this run', async () => {
  render(<SummaryRating runId={RUN} records={records} />)
  fireEvent.click(down())
  await screen.findByRole('dialog')
  expect(screen.getByText('送出後，這次摘要的提示詞（含病歷內容）與 AI 回答會傳到院內收件端。')).toBeVisible()
  for (const name of ['太冗長或重複', '漏掉重要資訊', '其他', '其他'])
    fireEvent.click(screen.getByRole('button', { name }))
  expect(screen.getByRole('button', { name: '漏掉重要資訊' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: '其他' })).toHaveAttribute('aria-pressed', 'false')
  fireEvent.change(screen.getByLabelText('補充說明（可不填）'), { target: { value: '  合成  說明  ' } })
  fireEvent.click(screen.getByRole('button', { name: '送出' }))
  expect(await screen.findByRole('status')).toHaveTextContent('已回報')
  expect(mockSendReport).toHaveBeenCalledWith(records, RUN, { rating: 'down', reasons: ['omission', 'verbose'], note: '合成 說明' })
  expect(mockBuildEvent).toHaveBeenCalledWith('down', RUN)
  expect(mockPostEvent).toHaveBeenCalledWith({ event_id: 'event-1', rating: 'down', run_id: RUN })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(down()).toHaveAttribute('aria-pressed', 'true')
})

it('sends with no problem type chosen', async () => {
  render(<SummaryRating runId={RUN} records={records} />)
  fireEvent.click(down())
  fireEvent.click(await screen.findByRole('button', { name: '送出' }))
  await screen.findByText('已回報')
  expect(mockSendReport).toHaveBeenCalledWith(records, RUN, { rating: 'down', reasons: [] })
})

it('never shows 已回報 when the report was not accepted', async () => {
  mockSendReport.mockResolvedValue(false)
  render(<SummaryRating runId={RUN} records={records} />)
  fireEvent.click(down())
  fireEvent.click(await screen.findByRole('button', { name: '送出' }))
  expect(await screen.findByRole('status')).toHaveTextContent('回報未送出')
  expect(screen.queryByText('已回報')).not.toBeInTheDocument()
})

it('another run (regenerated, another version or patient) starts unrated', async () => {
  let resolve: (accepted: boolean) => void = () => {}
  mockSendReport.mockImplementation(() => new Promise(r => { resolve = r }))
  const { rerender } = render(<SummaryRating runId={RUN} records={records} />)
  fireEvent.click(down())
  fireEvent.click(await screen.findByRole('button', { name: '送出' }))
  rerender(<SummaryRating runId={NEXT_RUN} records={records} />)
  await act(async () => { resolve(true) })
  expect(down()).toHaveAttribute('aria-pressed', 'false')
  expect(screen.queryByText('已回報')).not.toBeInTheDocument()
  fireEvent.click(up())
  rerender(<SummaryRating runId={RUN} records={records} />)
  expect(up()).toHaveAttribute('aria-pressed', 'false')
})

it('keeps a note to one line of at most 200 characters', () => {
  expect(cleanFeedbackNote('   ')).toBeUndefined()
  expect(cleanFeedbackNote('a‮b\tc')).toBe('ab c')
  expect(cleanFeedbackNote('字'.repeat(250))).toHaveLength(200)
})

const resend = async () => {
  expect(await screen.findByRole('status')).toHaveTextContent('回報未送出')
  fireEvent.click(down())
  fireEvent.click(await screen.findByRole('button', { name: '送出' }))
}

it('resending a failed report does not record a second rating for the same thumbs-down', async () => {
  mockSendReport.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  render(<SummaryRating runId={RUN} records={records} />)
  fireEvent.click(down())
  fireEvent.click(await screen.findByRole('button', { name: '寫了病歷沒有的內容' }))
  fireEvent.click(screen.getByRole('button', { name: '送出' }))
  await resend()
  expect(await screen.findByRole('status')).toHaveTextContent('已回報')
  expect(mockSendReport).toHaveBeenCalledTimes(2)
  expect(mockSendReport).toHaveBeenLastCalledWith(records, RUN, { rating: 'down', reasons: ['hallucination'] })
  expect(mockBuildEvent).toHaveBeenCalledTimes(1)
  expect(mockPostEvent).toHaveBeenCalledTimes(1)
  expect(mockSendEvent).not.toHaveBeenCalled()
})

it('a rating event that was not accepted is resent with the same event ID on retry', async () => {
  mockSendReport.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  mockPostEvent.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  render(<SummaryRating runId={RUN} records={records} />)
  fireEvent.click(down())
  fireEvent.click(await screen.findByRole('button', { name: '送出' }))
  await resend()
  expect(await screen.findByRole('status')).toHaveTextContent('已回報')
  expect(mockBuildEvent).toHaveBeenCalledTimes(1)
  expect(mockPostEvent.mock.calls.map(([event]) => event.event_id)).toEqual(['event-1', 'event-1'])
})

it('a new thumbs-down after the report was sent is a new rating', async () => {
  render(<SummaryRating runId={RUN} records={records} />)
  fireEvent.click(down())
  fireEvent.click(await screen.findByRole('button', { name: '送出' }))
  await screen.findByText('已回報')
  fireEvent.click(up())
  fireEvent.click(down())
  fireEvent.click(await screen.findByRole('button', { name: '送出' }))
  await screen.findByText('已回報')
  expect(mockPostEvent.mock.calls.map(([event]) => event.event_id)).toEqual(['event-1', 'event-2'])
})
