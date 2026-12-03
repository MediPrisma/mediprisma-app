import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QuickReportPanel } from '@/features/quick-report/components/QuickReportPanel'
import { useLabDataReportSourceStore } from '@/features/lab-data-report/report-source.store'
import { resolveInstitutionReportUrl, submitLabDataReport } from '@/features/lab-data-report/utils/submit-lab-data-report'
import { patientSecrets, type ReportScreenshot } from '@/features/quick-report/screenshot'
import { toast } from 'sonner'

jest.mock('@/src/application/providers/language.provider', () => ({
  useLanguage: () => ({ locale: 'zh-TW', t: jest.requireActual('@/src/shared/i18n/locales/zh-TW').zhTW }),
}))
jest.mock('@/src/application/providers/audience.provider', () => ({ useAudience: () => ({ audience: 'medical' }) }))
jest.mock('@/src/application/providers/auth.provider', () => ({ useAuth: () => ({ user: { email: 'doctor@example.test' } }) }))
jest.mock('@/src/application/hooks/clinical-data/use-clinical-data-query.hook', () => ({ useClinicalData: () => ({}) }))
jest.mock('@/src/application/hooks/chat/use-fhir-context.hook', () => ({ useFhirContext: () => ({ fhirServerUrl: null }) }))
jest.mock('@/src/shared/hooks/use-app-version.hook', () => ({ useAppVersion: () => '9.9.9' }))
jest.mock('@/src/application/feedback/feedback-request-headers', () => ({
  getFeedbackRequestHeaders: async () => ({ 'Content-Type': 'application/json' }),
}))
jest.mock('@/src/application/telemetry/launch-context', () => ({
  detectLaunchSource: () => Promise.resolve('import'),
  detectSite: () => mockSite,
}))
jest.mock('@/features/lab-data-report/utils/submit-lab-data-report', () => ({
  submitLabDataReport: jest.fn(),
  testLabDataReportConnection: jest.fn(),
  resolveInstitutionReportUrl: jest.fn(() => null),
}))
jest.mock('sonner', () => ({ toast: { loading: jest.fn(() => 'report-toast'), success: jest.fn(), error: jest.fn() } }))

let mockSite = 'unknown'
const observations = [{
  resourceType: 'Observation',
  status: 'final',
  category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }],
  code: { text: 'LDL', coding: [{ system: 'http://loinc.org', code: '13457-7' }] },
  effectiveDateTime: '2026-03-01',
  valueQuantity: { value: 98, unit: 'mg/dL' },
}]
const IMAGE = { contentType: 'image/jpeg' as const, data: '/9j/SYNTHETIC' }
const READY: ReportScreenshot = { status: 'ready', image: IMAGE, url: 'blob:synthetic-shot', masked: true }
const UNMASKED: ReportScreenshot = { ...READY, masked: false }
const fetchMock = jest.fn()
const onAttach = jest.fn()
const OPT_IN = '附上目前畫面截圖（遮蔽姓名、證號、生日、病歷號）'

function renderPanel(screenshot: ReportScreenshot) {
  const props = { open: true, onOpenChange: () => {}, onAttachScreenshot: onAttach }
  const view = render(<QuickReportPanel {...props} screenshot={screenshot} />)
  return { ...view, setScreenshot: (next: ReportScreenshot) => view.rerender(<QuickReportPanel {...props} screenshot={next} />) }
}

async function send(category: string) {
  await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: category }))
  fireEvent.click(screen.getByRole('button', { name: '送出' }))
  return screen.findByRole('alertdialog')
}

beforeEach(() => {
  jest.clearAllMocks()
  mockSite = 'unknown'
  ;(resolveInstitutionReportUrl as jest.Mock).mockReturnValue(null)
  ;(submitLabDataReport as jest.Mock).mockResolvedValue({ ok: true, reportId: 'LDR-20261203-ABCDEF12' })
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true, emailSent: true, reportId: 'FB-20261203-AAAA1111' }) })
  global.fetch = fetchMock as unknown as typeof fetch
  useLabDataReportSourceStore.setState({ source: { panels: [{ id: 'chem', label: '生化' }], observations, nameMode: 'standardized' } })
})

describe('QuickReportPanel screenshot', () => {
  it('資料錯誤 carries the screenshot as { contentType, data }, says so, and sends 項目對錯', async () => {
    renderPanel(READY)
    expect(screen.getByRole('img', { name: /畫面截圖/ })).toHaveAttribute('src', 'blob:synthetic-shot')
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: '資料錯誤' }))
    fireEvent.click(screen.getByRole('button', { name: '項目對錯' }))
    fireEvent.click(screen.getByRole('button', { name: '送出' }))
    const confirm = await screen.findByRole('alertdialog')
    expect(within(confirm).getByText('另附一張畫面截圖（姓名、證號、生日、病歷號已遮蔽）。')).toBeInTheDocument()
    fireEvent.click(within(confirm).getByRole('button', { name: '確定送出' }))
    await waitFor(() => expect(submitLabDataReport).toHaveBeenCalled())
    const payload = (submitLabDataReport as jest.Mock).mock.calls[0][0]
    expect(payload.screenshot).toEqual(IMAGE)
    expect(payload.problemType).toBe('wrong-item')
  })

  it('其他三類 carry it as the one 問題回報 image', async () => {
    renderPanel(READY)
    fireEvent.click(within(await send('畫面或操作')).getByRole('button', { name: '確定送出' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).images).toEqual([IMAGE])
  })

  it('off by default: unticked, no picture, and neither request carries one', async () => {
    renderPanel({ status: 'off' })
    expect(screen.getByRole('checkbox', { name: OPT_IN })).not.toBeChecked()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()

    const confirm = await send('資料錯誤')
    expect(within(confirm).queryByText(/畫面截圖/)).not.toBeInTheDocument()
    fireEvent.click(within(confirm).getByRole('button', { name: '確定送出' }))
    await waitFor(() => expect(submitLabDataReport).toHaveBeenCalled())
    expect((submitLabDataReport as jest.Mock).mock.calls[0][0]).not.toHaveProperty('screenshot')

    // 其他 is both a category and (under 資料錯誤) a 哪裡怪 chip: the category comes first.
    fireEvent.click(screen.getAllByRole('button', { name: '其他' })[0])
    fireEvent.click(screen.getByRole('button', { name: '送出' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '確定送出' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty('images')
    expect(onAttach).not.toHaveBeenCalled()
  })

  it('ticking asks for the shot; unticking a taken one drops it', async () => {
    const view = renderPanel({ status: 'off' })
    fireEvent.click(screen.getByRole('checkbox', { name: OPT_IN }))
    expect(onAttach).toHaveBeenLastCalledWith(true)
    view.setScreenshot(READY)
    expect(screen.getByRole('checkbox', { name: OPT_IN })).toBeChecked()
    fireEvent.click(screen.getByRole('checkbox', { name: OPT_IN }))
    expect(onAttach).toHaveBeenLastCalledWith(false)
  })

  it('a failed capture says why and still sends, without a screenshot', async () => {
    renderPanel({ status: 'failed', reason: 'too-large' })
    expect(screen.getByText('無法擷取畫面（too-large），回報照常送出。')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: OPT_IN })).not.toBeChecked()
    fireEvent.click(within(await send('資料錯誤')).getByRole('button', { name: '確定送出' }))
    await waitFor(() => expect(submitLabDataReport).toHaveBeenCalled())
    expect((submitLabDataReport as jest.Mock).mock.calls[0][0]).not.toHaveProperty('screenshot')
    expect(toast.loading).toHaveBeenCalled()
  })

  it('waits for the capture before 送出', async () => {
    renderPanel({ status: 'capturing' })
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: '其他' }))
    expect(screen.getByRole('button', { name: '送出' })).toBeDisabled()
    expect(screen.getByText('正在擷取畫面…')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: OPT_IN })).toBeChecked()
    // Enter in the note waits as well.
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})

// Guard: a screenshot whose masking did not finish may show the patient's
// name or IDs. An unmasked patient screen must not leave the hospital: it may
// go to the 北榮 Gateway (資料錯誤 → 機構) only — never to the team's
// Firebase (submitLabDataReport to 'team'), sendFeedback or its e-mail.
describe('QuickReportPanel — screenshot whose masking did not finish', () => {
  const sent = (destination: string) => (submitLabDataReport as jest.Mock).mock.calls
    .filter(([, options]) => (options?.destination ?? 'team') === destination).map(([payload]) => payload)

  it('北榮 route, 團隊和機構: kept, ticked, marked, and only the institution copy carries it', async () => {
    mockSite = 'vghtpe'
    ;(resolveInstitutionReportUrl as jest.Mock).mockReturnValue('https://gateway.example.test/lab-reports')
    renderPanel(UNMASKED)
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: '資料錯誤' }))
    expect(screen.getByRole('checkbox', { name: OPT_IN })).toBeChecked()
    expect(screen.getByRole('img', { name: '畫面截圖（遮蔽未完成）' })).toBeInTheDocument()
    expect(screen.getByText('遮蔽未完成，只送院內')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '送出' }))
    const confirm = await screen.findByRole('alertdialog')
    expect(within(confirm).getByText('另附一張畫面截圖（遮蔽未完成，只送院內）。')).toBeInTheDocument()
    fireEvent.click(within(confirm).getByRole('button', { name: '確定送出' }))
    await waitFor(() => expect(sent('institution')).toHaveLength(1))
    expect(sent('institution')[0].screenshot).toEqual(IMAGE)
    expect(sent('team')).toHaveLength(1)
    expect(sent('team')[0]).not.toHaveProperty('screenshot') // unmasked screen sent to the team
  })

  it('no Gateway destination (not 北榮): not attached, unticked, with the short notice', async () => {
    renderPanel(UNMASKED)
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: '資料錯誤' }))
    expect(screen.getByRole('checkbox', { name: OPT_IN })).not.toBeChecked()
    expect(screen.getByText('無法擷取畫面（not-masked），回報照常送出。')).toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '送出' }))
    const confirm = await screen.findByRole('alertdialog')
    expect(within(confirm).queryByText(/畫面截圖/)).not.toBeInTheDocument()
    fireEvent.click(within(confirm).getByRole('button', { name: '確定送出' }))
    await waitFor(() => expect(submitLabDataReport).toHaveBeenCalled())
    for (const payload of sent('team')) expect(payload).not.toHaveProperty('screenshot') // unmasked screen sent to the team
  })

  it('not 北榮: unticked with the notice before a category is chosen', () => {
    renderPanel(UNMASKED)
    expect(screen.getByRole('checkbox', { name: OPT_IN })).not.toBeChecked()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.getByText('無法擷取畫面（not-masked），回報照常送出。')).toBeInTheDocument()
  })

  it('北榮 route without a Gateway set up: unticked with the notice, even under 僅機構', async () => {
    mockSite = 'vghtpe'
    renderPanel(UNMASKED)
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: '資料錯誤' }))
    fireEvent.click(screen.getByRole('radio', { name: '僅機構' }))
    expect(screen.getByRole('checkbox', { name: OPT_IN })).not.toBeChecked()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.getByText('無法擷取畫面（not-masked），回報照常送出。')).toBeInTheDocument()
  })

  it('北榮 route with a Gateway but no lab rows (資料錯誤 off): unticked with the notice', async () => {
    mockSite = 'vghtpe'
    ;(resolveInstitutionReportUrl as jest.Mock).mockReturnValue('https://gateway.example.test/lab-reports')
    useLabDataReportSourceStore.setState({ source: { panels: [], observations: [], nameMode: 'standardized' } })
    renderPanel(UNMASKED)
    await act(async () => {})
    expect(screen.getByRole('button', { name: '資料錯誤' })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: OPT_IN })).not.toBeChecked()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it.each(['AI 或建議有誤', '畫面或操作', '其他'])('%s (sendFeedback, e-mail): never carries it, even on the 北榮 route', async (category) => {
    mockSite = 'vghtpe'
    ;(resolveInstitutionReportUrl as jest.Mock).mockReturnValue('https://gateway.example.test/lab-reports')
    renderPanel(UNMASKED)
    const confirm = await send(category)
    expect(within(confirm).queryByText(/畫面截圖/)).not.toBeInTheDocument()
    fireEvent.click(within(confirm).getByRole('button', { name: '確定送出' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty('images') // unmasked screen e-mailed
  })
})

describe('patientSecrets', () => {
  it('lists the name forms, identifier values and birth date', () => {
    expect(patientSecrets({
      id: 'p1',
      resourceType: 'Patient',
      name: [{ text: '王小華', family: '王', given: ['小華'] }],
      identifier: [{ value: 'Z299999999' }, { value: '0012345' }],
      birthDate: '1950-01-02',
    })).toEqual(expect.arrayContaining(['王小華', 'Z299999999', '0012345', '1950-01-02', '1950/01/02']))
    expect(patientSecrets(null)).toEqual([])
  })
})

describe('maskRects', () => {
  const rect = (left: number, top: number) => ({ left, top, width: 40, height: 12, right: left + 40, bottom: top + 12 }) as DOMRect
  const originals = {
    range: Range.prototype.getClientRects,
    element: Element.prototype.getBoundingClientRect,
    visible: (Element.prototype as any).checkVisibility,
  }
  afterEach(() => {
    Range.prototype.getClientRects = originals.range
    Element.prototype.getBoundingClientRect = originals.element
    ;(Element.prototype as any).checkVisibility = originals.visible
    document.body.innerHTML = ''
  })

  it('takes marked fields, and unmarked text holding the name, an ID or a chart number — not dates or values', async () => {
    const { maskRects } = await import('@/features/quick-report/screenshot')
    document.body.innerHTML = `
      <span data-report-mask id="marked">whatever</span>
      <p id="name">備註：王小華 回診</p>
      <p id="id">Z299999999</p>
      <p id="chart">病歷號 0012345</p>
      <p id="date">2026-03-01 LDL 98 mg/dL</p>
      <p id="hidden">王小華</p>`
    const top: Record<string, number> = { name: 10, id: 30, chart: 50, date: 70, hidden: 90 }
    Range.prototype.getClientRects = function (this: Range) {
      const id = (this.startContainer as Element).parentElement?.id ?? ''
      return [rect(5, top[id] ?? 0)] as unknown as DOMRectList
    }
    Element.prototype.getBoundingClientRect = function () { return rect(100, 100) }
    ;(Element.prototype as any).checkVisibility = function (this: Element) { return this.id !== 'hidden' }
    const tops = maskRects(['王小華']).map((r) => r.top)
    expect(tops).toEqual([100, 10, 30, 50])
  })
})
