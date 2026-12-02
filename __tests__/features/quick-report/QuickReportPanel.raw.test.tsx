import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { QuickReportPanel } from '@/features/quick-report/components/QuickReportPanel'
import { useLabDataReportSourceStore } from '@/features/lab-data-report/report-source.store'
import { submitLabDataReport } from '@/features/lab-data-report/utils/submit-lab-data-report'
import { readRawLabRows } from '@/features/lab-data-report/utils/read-raw-lab-rows'
import { extractRawLabRows } from '@/features/lab-data-report/utils/raw-lab-rows'

// The 雲端病歷 route on ?site=vghtpe, with no institution Gateway set up:
// 資料錯誤's confirmation says what the original dialog says.
jest.mock('@/src/application/providers/language.provider', () => ({
  useLanguage: () => ({ locale: 'zh-TW', t: jest.requireActual('@/src/shared/i18n/locales/zh-TW').zhTW }),
}))
jest.mock('@/src/application/providers/audience.provider', () => ({ useAudience: () => ({ audience: 'medical' }) }))
jest.mock('@/src/application/providers/auth.provider', () => ({ useAuth: () => ({ user: null }) }))
jest.mock('@/src/application/hooks/clinical-data/use-clinical-data-query.hook', () => ({ useClinicalData: () => ({}) }))
jest.mock('@/src/application/hooks/chat/use-fhir-context.hook', () => ({ useFhirContext: () => ({ fhirServerUrl: null }) }))
jest.mock('@/src/shared/hooks/use-app-version.hook', () => ({ useAppVersion: () => '9.9.9' }))
jest.mock('@/src/application/telemetry/launch-context', () => ({
  detectLaunchSource: () => Promise.resolve('medcloud2'),
  detectSite: () => 'vghtpe',
}))
jest.mock('@/features/lab-data-report/utils/submit-lab-data-report', () => ({
  submitLabDataReport: jest.fn(),
  testLabDataReportConnection: jest.fn(),
  resolveInstitutionReportUrl: jest.fn(() => null),
}))
jest.mock('sonner', () => ({ toast: { loading: jest.fn(() => 'report-toast'), success: jest.fn(), error: jest.fn() } }))
jest.mock('@/features/lab-data-report/utils/read-raw-lab-rows', () => ({
  importedBundleId: jest.fn(() => Promise.resolve('bundle-1')),
  readRawLabRows: jest.fn(),
}))

const SD = 'https://cloud-wildcatch.invalid/fhir/StructureDefinition/'
const observations = [{
  resourceType: 'Observation',
  status: 'final',
  category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }],
  code: { text: 'Hb', coding: [{ system: 'http://loinc.org', code: '718-7' }] },
  specimen: { display: 'Blood' },
  effectiveDateTime: '2026-03-02T09:30:00+08:00',
  valueQuantity: { value: 11.2, unit: 'g/dL' },
  extension: [{ url: `${SD}medcloud-source-data-mark`, valueString: 'S' }],
}]
const extract = extractRawLabRows(JSON.stringify({
  patient: 'SYNTHETIC',
  endpoints: {
    '/imu/api/imue0060/imue0060s02/get-data': {
      status: 200,
      body: JSON.stringify({ robject: [
        { r: 1, order_code: '08003C', assay_item_name: 'Hb', assay_value: '11.2', unit_data: 'g/dL', case_time: '2026-03-02T09:30:00+08:00', hosp: '合成醫院甲' },
        { r: 2, order_code: '09005C', assay_item_name: 'Glu AC', assay_value: '98', unit_data: 'mg/dL', case_time: '2026-03-02T09:30:00+08:00', hosp: '合成醫院甲' },
      ] }),
    },
  },
}))!

async function openConfirm() {
  render(<QuickReportPanel open onOpenChange={() => {}} screenshot={{ status: "removed" }} onRemoveScreenshot={() => {}} />)
  await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: '資料錯誤' }))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '送出' })) })
  return screen.findByRole('alertdialog')
}

beforeEach(() => {
  jest.clearAllMocks()
  ;(submitLabDataReport as jest.Mock).mockResolvedValue({ ok: true, reportId: 'LDR-20261203-ABCDEF12' })
  useLabDataReportSourceStore.setState({ source: { panels: [{ id: 'cbc', label: '血液' }], observations, nameMode: 'standardized' } })
})

describe('QuickReportPanel 資料錯誤 confirmation', () => {
  it('says the raw rows go along, and that the institution is not set up so only the team gets it', async () => {
    ;(readRawLabRows as jest.Mock).mockResolvedValue({ ok: true, extract, expiresAt: Date.now() + 60_000 })
    const confirm = await openConfirm()
    expect(within(confirm).getByText('確定送出這 1 筆檢驗資料（含數值）？')).toBeInTheDocument()
    expect(within(confirm).getByText('院內收件端尚未啟用，這次只送給開發團隊。')).toBeInTheDocument()
    expect(await within(confirm).findByText('另附 2 列雲端病歷原始檢驗列。')).toBeInTheDocument()
    fireEvent.click(within(confirm).getByRole('button', { name: '確定送出' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect((submitLabDataReport as jest.Mock).mock.calls[0][0].rawSource.rows).toHaveLength(2)
  })

  it('says why the raw rows are missing when the read fails', async () => {
    ;(readRawLabRows as jest.Mock).mockResolvedValue({ ok: false, code: 'PATIENT_UNVERIFIED' })
    const confirm = await openConfirm()
    expect(await within(confirm).findByText(/雲端病歷原始資料無法取得（雲端病歷分頁已關閉，或無法確認病人），這次只送轉換後的結果/)).toBeInTheDocument()
  })

  it('lets the raw rows be left out, as the original dialog does', async () => {
    render(<QuickReportPanel open onOpenChange={() => {}} screenshot={{ status: "removed" }} onRemoveScreenshot={() => {}} />)
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: '資料錯誤' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '附上雲端病歷原始檢驗列' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '送出' })) })
    const confirm = await screen.findByRole('alertdialog')
    expect(within(confirm).queryByText(/雲端病歷原始/)).not.toBeInTheDocument()
    fireEvent.click(within(confirm).getByRole('button', { name: '確定送出' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(readRawLabRows).not.toHaveBeenCalled()
    expect((submitLabDataReport as jest.Mock).mock.calls[0][0].rawSource).toBeUndefined()
  })
})
