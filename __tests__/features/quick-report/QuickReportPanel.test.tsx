import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QuickReportPanel } from '@/features/quick-report/components/QuickReportPanel'
import { LabDataReportDialog } from '@/features/lab-data-report/components/LabDataReportDialog'
import { useLabDataReportSourceStore } from '@/features/lab-data-report/report-source.store'
import { submitLabDataReport } from '@/features/lab-data-report/utils/submit-lab-data-report'
import { toast } from 'sonner'

jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({
  usePatient: () => ({ patient: { id: 'demo' } }),
}))
jest.mock('@/src/application/providers/language.provider', () => ({
  useLanguage: () => ({
    locale: 'zh-TW',
    t: jest.requireActual('@/src/shared/i18n/locales/zh-TW').zhTW,
  }),
}))
jest.mock('@/src/application/providers/audience.provider', () => ({
  useAudience: () => ({ audience: 'medical' }),
}))
jest.mock('@/src/application/providers/auth.provider', () => ({
  useAuth: () => mockAuth,
}))
const mockAuth: { user: { email?: string } | null } = { user: { email: 'doctor@example.test' } }
const mockClinicalData = { observations: [] as unknown[] }
jest.mock('@/src/application/hooks/clinical-data/use-clinical-data-query.hook', () => ({
  useClinicalData: () => mockClinicalData,
}))
jest.mock('@/src/application/hooks/chat/use-fhir-context.hook', () => ({
  useFhirContext: () => ({ fhirServerUrl: 'https://fhir.example.test/r4' }),
}))
jest.mock('@/src/shared/hooks/use-app-version.hook', () => ({
  useAppVersion: () => '9.9.9',
}))
jest.mock('@/src/application/feedback/feedback-request-headers', () => ({
  getFeedbackRequestHeaders: async () => ({ 'Content-Type': 'application/json' }),
}))
jest.mock('@/src/application/telemetry/launch-context', () => ({
  detectLaunchSource: () => Promise.resolve('import'),
  detectSite: () => 'unknown',
}))
jest.mock('@/features/lab-data-report/utils/submit-lab-data-report', () => ({
  submitLabDataReport: jest.fn(),
  testLabDataReportConnection: jest.fn(),
  resolveInstitutionReportUrl: jest.fn(() => null),
}))
jest.mock('sonner', () => ({
  toast: { loading: jest.fn(() => 'report-toast'), success: jest.fn(), error: jest.fn() },
}))

const LOINC = 'http://loinc.org'
const row = (id: string, date: string, loinc: string, text: string, value: number) => ({
  resourceType: 'Observation',
  id,
  status: 'final',
  subject: { reference: 'Patient/SYNTHETIC' },
  category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }],
  code: { text, coding: [{ system: LOINC, code: loinc }] },
  effectiveDateTime: date,
  valueQuantity: { value, unit: 'g/dL' },
})
const observations = [
  row('a', '2026-03-01T09:30:00+08:00', '718-7', 'Hb', 13.2),
  row('b', '2026-02-01', '718-7', 'Hb', 12.9),
  row('c', '2026-03-01', '777-3', 'PLT', 250),
]
const panels = [{ id: 'cbc', label: '血液' }]
const onOpenChange = jest.fn()
const fetchMock = jest.fn()
const NOTE = 'LDL 欄出現別的項目'
const LONG_NOTE = '按下產生之後畫面一直轉圈，等了很久都沒有出現結果'

async function renderPanel() {
  render(<QuickReportPanel open onOpenChange={onOpenChange} screenshot={{ status: "off" }} onAttachScreenshot={() => {}} />)
  await act(async () => {})
}

async function confirmSend() {
  fireEvent.click(screen.getByRole('button', { name: '送出' }))
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '確定送出' }))
}

beforeEach(() => {
  jest.clearAllMocks()
  ;(submitLabDataReport as jest.Mock).mockResolvedValue({ ok: true, reportId: 'LDR-20261203-ABCDEF12' })
  global.fetch = fetchMock as unknown as typeof fetch
  useLabDataReportSourceStore.setState({ source: { panels, observations, nameMode: 'standardized' } })
  mockClinicalData.observations = []
  mockAuth.user = { email: 'doctor@example.test' }
})

describe('QuickReportPanel', () => {
  it('資料錯誤 sends the same report as the cumulative report\'s own 回報, given the same input', async () => {
    // The existing dialog: 分錯類 + a note.
    const existing = render(
      <LabDataReportDialog open onOpenChange={jest.fn()} panels={panels} observations={observations} nameMode="standardized" />,
    )
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: '分錯類' }))
    fireEvent.change(screen.getByLabelText('一句話說明（可不填，勿填病人資料）'), { target: { value: NOTE } })
    fireEvent.click(screen.getByRole('button', { name: '送出 3 筆' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '確定送出' }))
    await waitFor(() => expect(submitLabDataReport).toHaveBeenCalledTimes(1))
    existing.unmount()

    // The header panel: 資料錯誤 → 分錯類 → the same note → 送出 → 確定送出.
    await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: '資料錯誤' }))
    fireEvent.click(screen.getByRole('button', { name: '分錯類' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: NOTE } })
    fireEvent.click(screen.getByRole('button', { name: '送出' }))
    const confirm = await screen.findByRole('alertdialog')
    expect(within(confirm).getByText('確定送出這 3 筆檢驗資料（含數值）？')).toBeInTheDocument()
    fireEvent.click(within(confirm).getByRole('button', { name: '確定送出' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    await waitFor(() => expect(submitLabDataReport).toHaveBeenCalledTimes(2))

    const [[fromDialog, dialogOptions], [fromPanel, panelOptions]] = (submitLabDataReport as jest.Mock).mock.calls
    expect(fromPanel).toEqual(fromDialog)
    expect(panelOptions).toEqual(dialogOptions)
    expect(fromPanel).toEqual(expect.objectContaining({ problemType: 'wrong-panel', description: NOTE }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已送出，謝謝回報', expect.objectContaining({
      description: '回報編號 LDR-20261203-ABCDEF12',
    })))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['AI 或建議有誤', 'ai'],
    ['畫面或操作', 'ui'],
    ['其他', 'other'],
  ])('%s goes to the 問題回報 endpoint with the signed-in email', async (label, issueType) => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, emailSent: true, reportId: 'FB-20261203-AAAA1111' }),
    })
    await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: label }))
    // 資料錯誤's 哪裡怪 is not offered here.
    expect(screen.queryByRole('button', { name: '分錯類' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: LONG_NOTE } })
    await confirmSend()
    expect(onOpenChange).toHaveBeenCalledWith(false)

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('問題回報已送達', expect.objectContaining({
      description: '回報編號：FB-20261203-AAAA1111',
    })))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/feedback')
    const body = JSON.parse(init.body)
    expect(body).toEqual(expect.objectContaining({
      issueType,
      email: 'doctor@example.test',
      severity: 'medium',
      source: 'quick',
      description: LONG_NOTE,
    }))
    expect(body.reportId).toMatch(/^FB-\d{8}-[A-Z0-9]{8}$/)
    expect(body.systemInfo).toEqual(expect.objectContaining({ appVersion: '9.9.9', fhirServerOrigin: 'https://fhir.example.test', launchSource: 'import' }))
    expect(submitLabDataReport).not.toHaveBeenCalled()
  })

  it('keeps a failed 問題回報 and resends the same request from 重試', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true, emailSent: true, reportId: 'FB-20261203-BBBB2222' }) })
    await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: '其他' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: LONG_NOTE } })
    await confirmSend()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('發送失敗，內容仍保留，請稍後再試。', expect.objectContaining({
      action: expect.objectContaining({ label: '重試' }),
    })))
    const retry = (toast.error as jest.Mock).mock.calls[0][1].action
    const preventDefault = jest.fn()
    act(() => retry.onClick({ preventDefault }))
    expect(preventDefault).toHaveBeenCalled()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('問題回報已送達', expect.objectContaining({
      description: '回報編號：FB-20261203-BBBB2222',
    })))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][1].body).toBe(fetchMock.mock.calls[0][1].body)
  })

  it('keeps a failed 資料錯誤 report and resends it from 重試', async () => {
    ;(submitLabDataReport as jest.Mock)
      .mockReset()
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValueOnce({ ok: true, reportId: 'LDR-20261203-CCCC3333' })
    await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: '資料錯誤' }))
    await confirmSend()
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    act(() => (toast.error as jest.Mock).mock.calls[0][1].action.onClick({ preventDefault: jest.fn() }))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    const [[first], [second]] = (submitLabDataReport as jest.Mock).mock.calls
    expect(second).toEqual(first)
  })

  it('blocks a note with an identifier; a short note or none is fine', async () => {
    await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: '其他' }))
    const note = screen.getByRole('textbox')
    fireEvent.change(note, { target: { value: '病歷號 12345678' } })
    expect(screen.getByText(/說明裡似乎有長串數字/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '送出' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

    expect(fetchMock).not.toHaveBeenCalled()

    fireEvent.change(note, { target: { value: '' } })
    expect(screen.getByRole('textbox', { name: '一句話說明（可不填，勿填病人資料）' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '送出' }))
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
  })

  it.each(['AI 或建議有誤', '畫面或操作', '其他'])('%s signed out sends no email (optional per firebase-backend#13)', async (label) => {
    mockAuth.user = null
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true, emailSent: true, reportId: 'FB-20261203-DDDD4444' }) })
    await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: label }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '太慢' } })
    await confirmSend()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(expect.objectContaining({ email: '', description: '太慢' }))
  })

  it('before the cumulative report is opened, 資料錯誤 sends the lab rows of the record', async () => {
    useLabDataReportSourceStore.setState({ source: null })
    mockClinicalData.observations = observations
    await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: '資料錯誤' }))
    await confirmSend()
    await waitFor(() => expect(submitLabDataReport).toHaveBeenCalled())
    expect((submitLabDataReport as jest.Mock).mock.calls[0][0].rows).toHaveLength(3)
  })

  it('offers 資料錯誤 only when the record has lab rows', async () => {
    useLabDataReportSourceStore.setState({ source: null })
    await renderPanel()
    expect(screen.getByRole('button', { name: '資料錯誤' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '送出' })).toBeDisabled()
  })
})
