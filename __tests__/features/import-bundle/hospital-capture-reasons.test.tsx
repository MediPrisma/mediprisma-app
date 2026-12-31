import { act, fireEvent, render, screen } from '@testing-library/react'
import { ProgressiveImportStatus } from '@/features/import-bundle/components/ProgressiveImportStatus'
import { notifyBundleChanged } from '@/src/shared/utils/reset-on-bundle-change'
import { forgetOwnDoctor, readLocalBundleOwnDoctor, rememberLocalBundleCapture, setOwnDoctor } from '@/src/infrastructure/fhir/services/local-bundle-capture'

let mockLocale = 'zh-TW'
jest.mock('@/src/application/providers/language.provider', () => ({ useLanguage: () => ({ locale: mockLocale }) }))
let mockCurrent: { importId: string | null; phase: string } | null = null
jest.mock('@/src/application/hooks/use-progressive-import.hook', () => ({ useProgressiveImportStatus: () => mockCurrent }))
// app/page.tsx shows import status, missing data and the stored-record route on this one row.
const Banners = ProgressiveImportStatus

const FAILURE = 'https://github.com/voho0000/EHR-FHIR-BRIDGE/CodeSystem/capture-failure'
const COMPLETENESS = 'https://github.com/voho0000/EHR-FHIR-BRIDGE/CodeSystem/capture-completeness'
const bundle = (tags: object[]) => ({ resourceType: 'Bundle', meta: { tag: tags }, entry: [] })

beforeEach(() => { mockLocale = 'zh-TW'; mockCurrent = null; act(() => rememberLocalBundleCapture(null)) })

test('names each missing category with its reason, HTTP status and count', () => {
  render(<Banners />)
  expect(screen.queryByRole('status')).toBeNull()
  act(() => rememberLocalBundleCapture(bundle([
    { system: COMPLETENESS, code: 'partial' },
    { system: FAILURE, code: 'reports:timeout', display: '2' },
    { system: FAILURE, code: 'patient:http_error:500', display: '1' },
    { system: FAILURE, code: 'vitals:login_or_network', display: '1' },
  ])))
  expect(screen.getByRole('status')).toHaveTextContent(
    '院內資料未取得：檢查驗報告－北榮回應逾時（2 次）；病人基本資料－北榮回應錯誤（HTTP 500）；生命徵象－北榮登入可能過期或網路中斷。請核對 HIS。')
})

test('older partial captures without reasons still say data is missing; complete or non-hospital bundles show nothing', () => {
  render(<Banners />)
  act(() => rememberLocalBundleCapture(bundle([{ system: COMPLETENESS, code: 'partial' }])))
  expect(screen.getByRole('status')).toHaveTextContent('部分院內資料未取得（未記錄原因）；請核對 HIS。')
  act(() => rememberLocalBundleCapture(bundle([{ system: 'urn:oid:vgh.capture.mode', code: 'outpatient' }])))
  expect(screen.queryByRole('status')).toBeNull()
  act(() => rememberLocalBundleCapture(bundle([{ system: FAILURE, code: 'TEST-1:timeout', display: '1' }])))
  expect(screen.queryByRole('status')).toBeNull()
})

test('an expired HIS login and a lost connection are named separately', () => {
  render(<Banners />)
  act(() => rememberLocalBundleCapture(bundle([
    { system: FAILURE, code: 'reports:login_expired', display: '2' },
    { system: FAILURE, code: 'medications:network', display: '1' },
  ])))
  expect(screen.getByRole('status')).toHaveTextContent(
    '院內資料未取得：檢查驗報告－北榮登入已過期，請重新登入北榮後再取得（2 次）；用藥－無法連到北榮（網路中斷或北榮沒有回應）。請核對 HIS。')
})

test('a capture cut short by the visit limit or unmatched orders names that, not a missing reason', () => {
  render(<Banners />)
  act(() => rememberLocalBundleCapture(bundle([
    { system: COMPLETENESS, code: 'partial' },
    { system: FAILURE, code: 'encounters:visit_limit', display: '21' },
    { system: FAILURE, code: 'orders:order_unmatched', display: '101' },
  ])))
  expect(screen.getByRole('status')).toHaveTextContent(
    '院內資料不完整：門診紀錄－超過門診數上限，略過較舊門診（21 次）；醫囑－無法唯一對應申請序號，報告涵蓋範圍待核對（101 筆）。請核對 HIS。')
  act(() => rememberLocalBundleCapture(bundle([
    { system: FAILURE, code: 'reports:timeout', display: '1' },
    { system: FAILURE, code: 'orders:order_unmatched', display: '1' },
  ])))
  expect(screen.getByRole('status')).toHaveTextContent(
    '院內資料未取得：檢查驗報告－北榮回應逾時；醫囑－無法唯一對應申請序號，報告涵蓋範圍待核對（1 筆）。請核對 HIS。')
})

test('English wording', () => {
  mockLocale = 'en'
  render(<Banners />)
  act(() => rememberLocalBundleCapture(bundle([{ system: FAILURE, code: 'medications:his_busy:503', display: '3' }])))
  expect(screen.getByRole('status')).toHaveTextContent('Hospital records not captured: medications: HIS busy (HTTP 503, 3 times). Check HIS.')
})

const STORED = 'https://github.com/voho0000/EHR-FHIR-BRIDGE/CodeSystem/capture-stored-record'

test.each([
  ['used', '近一年院內資料取自門診助理的預看診存檔，之後的新資料另向院內系統擷取。'],
  ['none', '門診助理沒有這位病人的預看診存檔，這次全部改向院內系統擷取。'],
  ['signed_out', '這個瀏覽器還沒登入門診助理，這次全部改向院內系統擷取。'],
  ['timeout', '門診助理的預看診存檔讀取逾時，這次全部改向院內系統擷取。'],
  ['failed', '門診助理的預看診存檔讀取失敗，這次全部改向院內系統擷取。'],
  ['unusable', '門診助理的預看診存檔無法銜接新資料，這次全部改向院內系統擷取。'],
])('a capture tagged stored-record %s says so', (code, text) => {
  render(<Banners />)
  // 雲端懷爾抓抓 relays the code without its display.
  act(() => rememberLocalBundleCapture(bundle([{ system: STORED, code }])))
  expect(screen.getByRole('status')).toHaveTextContent(text)
})

test('no stored-record tag, an unknown code or the tag twice says nothing of the stored record', () => {
  render(<Banners />)
  for (const tags of [[], [{ system: STORED, code: 'skipped' }], [{ system: STORED }], [{ system: STORED, code: 'used' }, { system: STORED, code: 'none' }],
    [{ system: 'urn:oid:vgh.capture.base', code: 'assistant-record' }]]) {
    act(() => rememberLocalBundleCapture(bundle(tags)))
    expect(screen.queryByRole('status')).toBeNull()
  }
})

test('missing data and the stored-record route share one row, and have English wording', () => {
  render(<Banners />)
  act(() => rememberLocalBundleCapture(bundle([{ system: FAILURE, code: 'reports:timeout', display: '1' }, { system: STORED, code: 'used' }])))
  expect(screen.getAllByRole('status')).toHaveLength(1)
  expect(screen.getByRole('status')).toHaveTextContent('院內資料未取得：檢查驗報告－北榮回應逾時。請核對 HIS。 近一年院內資料取自門診助理的預看診存檔，之後的新資料另向院內系統擷取。')
  mockLocale = 'en'
  act(() => rememberLocalBundleCapture(bundle([{ system: STORED, code: 'none' }])))
  expect(screen.getByRole('status')).toHaveTextContent('The outpatient assistant holds no pre-visit record for this patient; this capture asked HIS for all records instead.')
  act(() => rememberLocalBundleCapture(bundle([{ system: FAILURE, code: 'reports:timeout', display: '1' }, { system: STORED, code: 'used' }])))
  expect(screen.getByRole('status')).toHaveTextContent('Hospital records not captured: test and imaging reports: HIS timed out. Check HIS. The past year of hospital records came from the outpatient assistant’s pre-visit record; HIS was asked only for newer records.')
})

test('with an import status showing, the stored-record note shares its row instead of adding one', () => {
  mockCurrent = { importId: 'import-a', phase: 'partial' }
  render(<Banners />)
  act(() => rememberLocalBundleCapture(bundle([{ system: STORED, code: 'used' }])))
  expect(screen.getAllByRole('status')).toHaveLength(1)
  expect(screen.getByRole('status')).toHaveTextContent('已載入部分院內門診資料，請核對 HIS。 近一年院內資料取自門診助理的預看診存檔，之後的新資料另向院內系統擷取。')
})

// The photo from clinic on 2026-12-10: three stacked rows for one capture.
test('an alert, missing data and the stored-record route are one row that leads with the alert', () => {
  mockCurrent = { importId: 'import-a', phase: 'source-unavailable' }
  render(<Banners />)
  act(() => rememberLocalBundleCapture(bundle([{ system: FAILURE, code: 'encounters:visit_limit', display: '1' }, { system: STORED, code: 'none' }])))
  expect(screen.queryByRole('status')).toBeNull()
  const row = screen.getByRole('alert')
  expect(row.textContent).toMatch(/^無法確認來源病人，已停止補載；請先核對病人後重新取得。 院內資料不完整：門診紀錄－超過門診數上限，略過較舊門診（1 次）。請核對 HIS。 門診助理沒有這位病人的預看診存檔/)
})

test('the row can be closed; a new capture brings it back even with the same wording', () => {
  mockCurrent = { importId: 'import-a', phase: 'partial' }
  const { rerender } = render(<Banners />)
  const tags = [{ system: FAILURE, code: 'reports:timeout', display: '1' }]
  act(() => rememberLocalBundleCapture(bundle(tags)))
  fireEvent.click(screen.getByRole('button', { name: '關閉' }))
  expect(screen.queryByRole('status')).toBeNull()
  rerender(<Banners />)
  expect(screen.queryByRole('status')).toBeNull()
  // The next Bundle stopping for the same reason is news.
  act(() => { notifyBundleChanged(); rememberLocalBundleCapture(bundle(tags)) })
  expect(screen.getByRole('status')).toHaveTextContent('檢查驗報告－北榮回應逾時')
  fireEvent.click(screen.getByRole('button', { name: '關閉' }))
  mockCurrent = { runId: 'run-2', importId: null, phase: 'source-unavailable' } as never
  rerender(<Banners />)
  mockCurrent = { runId: 'run-3', importId: null, phase: 'source-unavailable' } as never
  fireEvent.click(screen.getByRole('button', { name: '關閉' }))
  rerender(<Banners />)
  expect(screen.getByRole('alert')).toHaveTextContent('無法確認來源病人')
})

test('an expanded row goes back to one line for the next message', () => {
  const widths = jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(500)
  mockCurrent = { importId: 'import-a', phase: 'partial' }
  const { rerender } = render(<Banners />)
  act(() => rememberLocalBundleCapture(bundle([{ system: FAILURE, code: 'reports:timeout', display: '1' }])))
  fireEvent.click(screen.getByRole('button', { name: '展開全文' }))
  expect(screen.getByRole('button', { name: '收合' })).toHaveAttribute('aria-expanded', 'true')
  widths.mockReturnValue(0)
  mockCurrent = { importId: 'import-a', phase: 'loaded' }
  act(() => rememberLocalBundleCapture(bundle([])))
  rerender(<Banners />)
  expect(screen.queryByRole('button', { name: /收合|展開全文/ })).toBeNull()
  widths.mockRestore()
})

test('a browser not signed in to the outpatient assistant is offered the sign-in link, alone or on the status row', () => {
  render(<Banners />)
  act(() => rememberLocalBundleCapture(bundle([{ system: STORED, code: 'signed_out' }])))
  expect(screen.getByRole('link', { name: '登入門診助理' })).toHaveAttribute('href', 'https://opd-ai-agent.mediprisma.tw/')
  act(() => rememberLocalBundleCapture(bundle([{ system: STORED, code: 'none' }])))
  expect(screen.queryByRole('link')).toBeNull()
  act(() => { mockCurrent = { importId: 'import-a', phase: 'loaded' }; rememberLocalBundleCapture(bundle([{ system: STORED, code: 'signed_out' }])) })
  expect(screen.getAllByRole('status')).toHaveLength(1)
  expect(screen.getByRole('link', { name: '登入門診助理' })).toBeInTheDocument()
})

test('the viewing doctor’s code rides on the active Bundle only, and shows no notice of its own', () => {
  const OWN = 'https://github.com/voho0000/EHR-FHIR-BRIDGE/CodeSystem/own-doctor-id'
  render(<Banners />)
  act(() => rememberLocalBundleCapture(bundle([{ system: OWN, code: 'doc1234a' }])))
  expect(readLocalBundleOwnDoctor()).toBe('DOC1234A')
  expect(screen.queryByRole('status')).toBeNull()
  // Two different codes name nobody; neither does a Bundle without one, nor an invalid code.
  act(() => rememberLocalBundleCapture(bundle([{ system: OWN, code: 'DOC1234A' }, { system: OWN, code: 'DOC5678B' }])))
  expect(readLocalBundleOwnDoctor()).toBeNull()
  act(() => rememberLocalBundleCapture(bundle([{ system: OWN, code: '王志明' }])))
  expect(readLocalBundleOwnDoctor()).toBeNull()
  act(() => rememberLocalBundleCapture(bundle([{ system: OWN, code: 'DOC1234A' }])))
  act(() => rememberLocalBundleCapture(bundle([])))
  expect(readLocalBundleOwnDoctor()).toBeNull()
})

test('a Bundle not handed over by 北榮懷爾抓抓 loses any doctor code it carries', () => {
  const OWN = 'https://github.com/voho0000/EHR-FHIR-BRIDGE/CodeSystem/own-doctor-id'
  const keep = { system: 'urn:oid:vgh.capture.mode', code: 'outpatient' }
  const picked = bundle([keep, { system: OWN, code: 'DOC1234A' }])
  forgetOwnDoctor(picked)
  expect(picked.meta.tag).toEqual([keep])
  act(() => rememberLocalBundleCapture(picked))
  expect(readLocalBundleOwnDoctor()).toBeNull()
  expect(() => forgetOwnDoctor({ resourceType: 'Bundle' })).not.toThrow()
})

test('the clinic’s doctor the assistant names replaces the capturing doctor’s code', () => {
  const OWN = 'https://github.com/voho0000/EHR-FHIR-BRIDGE/CodeSystem/own-doctor-id'
  const captured = bundle([{ system: OWN, code: 'DOC5678B' }])
  forgetOwnDoctor(captured)
  setOwnDoctor(captured, 'doc1234a')
  act(() => rememberLocalBundleCapture(captured))
  expect(readLocalBundleOwnDoctor()).toBe('DOC1234A')
  const unreadable = { resourceType: 'Bundle' }
  setOwnDoctor(unreadable, '陳怡君')
  expect(unreadable).toEqual({ resourceType: 'Bundle' })
})
