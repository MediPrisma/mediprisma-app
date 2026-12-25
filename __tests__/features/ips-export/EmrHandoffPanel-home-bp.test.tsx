// 帶回紀錄 with 居家血壓 722: only for the accounts the home-measurement
// service lets in, the same answer as the vitals card, and never one patient's
// readings under another.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { zhTW } from '@/src/shared/i18n/locales/zh-TW'
import { EmrHandoffPanel } from '@/features/ips-export/components/EmrHandoffPanel'
import { VitalsCard } from '@/features/clinical-summary/vitals/VitalsCard'
import { starterTokens } from '@/features/ips-export/utils/emr-custom-format'
import { useOutpatientPrefsStore } from '@/src/application/stores/outpatient-prefs.store'

let mockPatient: any
let mockUser: any
const mockCopy = jest.fn(async (_text: string) => true)

jest.mock('@/src/application/providers/language.provider', () => ({
  useLanguage: () => ({ locale: 'zh-TW', t: jest.requireActual('@/src/shared/i18n/locales/zh-TW').zhTW }),
}))
jest.mock('@/src/application/providers/auth.provider', () => ({
  useAuth: () => ({ user: mockUser, anonymousUid: null }),
}))
jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({
  usePatient: () => ({ patient: mockPatient, loading: false, error: null }),
  usePatientQuery: () => ({ data: mockPatient }),
}))
jest.mock('@/src/application/hooks/clinical-data/use-clinical-data-query.hook', () => ({
  useClinicalDataQuery: () => ({ data: { observations: [], diagnosticReports: [] } }),
}))
jest.mock('@/src/application/hooks/report-interpretation/use-report-interpretation.hook', () => ({ useReportInterpretation: jest.fn() }))
jest.mock('@/src/shared/hooks/use-copy-to-clipboard', () => ({ useCopyToClipboard: () => ({ copy: mockCopy }) }))
jest.mock('@/src/application/telemetry/usage-analytics', () => ({ trackEvent: jest.fn() }))
jest.mock('@/features/clinical-summary/vitals/hooks/useVitals', () => ({ useVitals: () => ({ vitalSigns: [], isLoading: false, error: null }) }))
jest.mock('@/features/clinical-summary/vitals/utils/home-measurement-access', () => ({
  isHomeMeasurementPilotUser: async (user: any) => user?.email === 'pilot@example.test',
}))
jest.mock('@/features/clinical-summary/vitals/utils/home-measurement-readings', () => ({
  ...jest.requireActual('@/features/clinical-summary/vitals/utils/home-measurement-readings'),
  currentIdToken: async () => 'synthetic-token',
}))

const x = zhTW.ipsExport.emrHandoff
const patient = (chart: string) => ({ id: chart, resourceType: 'Patient', identifier: [{ system: 'urn:oid:his.patient.mrn', value: chart }] })
const WEEK = { start: '2026-12-17', end: '2026-12-23', systolic: 121, diastolic: 77, heartRate: 71, days: 7, sessions: 10, sufficient: true, dataComplete: true }
const serve = (byChart: Record<string, unknown>) => {
  global.fetch = jest.fn(async (_url: string, init: any) => ({
    ok: true, json: async () => ({ matches: [byChart[JSON.parse(init.body).chart]] }),
  })) as any
}
const seed = (withHomeBp = true) => useOutpatientPrefsStore.getState().update('doc-1', {
  formats: [{
    id: 'f1', name: '門診', tokens: withHomeBp ? starterTokens('homeBp', []) : starterTokens('lipid', []),
    labRule: 'sameDay', missingText: '—', dateStyle: 'monYy', emptyLines: 'omit',
  }],
  activeFormatId: 'f1', handoffMode: 'custom',
})
let client: QueryClient
const show = (ui = <EmrHandoffPanel />) => <QueryClientProvider client={client}>{ui}</QueryClientProvider>
const LINE = "Mean Home BP 121/77mmHg,71/min (Dec'26)"
const realFetch = global.fetch

beforeEach(() => {
  client = new QueryClient()
  useOutpatientPrefsStore.setState({ byUser: {}, syncMeta: {} })
  mockCopy.mockClear()
  mockUser = { uid: 'doc-1', email: 'pilot@example.test', emailVerified: true }
  mockPatient = patient('1000001')
  serve({ 1000001: { readingDays: 7, homeBp: WEEK }, 1000002: { readingDays: 0 } })
})
afterEach(() => { client.clear(); global.fetch = realFetch })

it('copies the 722 line, even for a patient with no lab or report loaded', async () => {
  seed()
  render(show())
  await waitFor(() => expect(screen.getByTestId('emr-custom-preview')).toHaveTextContent(LINE))
  fireEvent.click(screen.getByRole('button', { name: `${x.custom.copy} 門診` }))
  await waitFor(() => expect(mockCopy).toHaveBeenCalledWith(LINE))
})

it('shares one request with the vitals card', async () => {
  seed()
  render(show(<><VitalsCard /><EmrHandoffPanel /></>))
  await waitFor(() => expect(screen.getByTestId('emr-custom-preview')).toHaveTextContent(LINE))
  expect(screen.getByTestId('vitals-home-bp')).toHaveTextContent('121/77 mmHg')
  expect(global.fetch).toHaveBeenCalledTimes(1)
})

it('never shows the previous patient’s readings', async () => {
  seed()
  const { rerender } = render(show())
  await waitFor(() => expect(screen.getByTestId('emr-custom-preview')).toHaveTextContent(LINE))
  mockPatient = patient('1000002')
  rerender(show())
  expect(screen.getByTestId('emr-custom-preview')).not.toHaveTextContent('121')
  await screen.findByText(x.custom.notes.homeBpNoneOmitted.replace('{line}', '1'))
  expect(screen.getByTestId('emr-custom-preview')).not.toHaveTextContent('121')
})

it('leaves the line out and says it could not ask when off the hospital network', async () => {
  seed()
  global.fetch = jest.fn(async () => { throw new TypeError('Failed to fetch') }) as any
  render(show())
  await screen.findByText(x.custom.notes.homeBpUnavailable.replace('{line}', '1'))
  expect(screen.getByRole('button', { name: /1 行先不放/ })).toBeDisabled()
})

it('offers the fields and the example to a pilot account', async () => {
  seed()
  render(show())
  await waitFor(() => expect(screen.getByTestId('emr-custom-preview')).toHaveTextContent(LINE))
  fireEvent.click(screen.getByRole('button', { name: x.custom.newFormat }))
  const dialog = within(screen.getByRole('dialog'))
  const section = within(dialog.getByRole('region', { name: x.editor.insertHomeBp }))
  fireEvent.click(section.getByRole('button', { name: '＋ 收縮壓' }))
  fireEvent.click(dialog.getByRole('button', { name: x.custom.starterHomeBp }))
  fireEvent.click(dialog.getByRole('button', { name: zhTW.common.save }))
  expect(useOutpatientPrefsStore.getState().byUser['doc-1'].formats[1].tokens).toEqual([
    { kind: 'homeBp', field: 'systolic' }, { kind: 'newline' }, ...starterTokens('homeBp', []),
  ])
})

it('asks nothing and offers nothing for any other account', async () => {
  seed()
  mockUser = { uid: 'doc-1', email: 'someone@example.test', emailVerified: true }
  render(show())
  fireEvent.click(screen.getByRole('button', { name: x.custom.newFormat }))
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(screen.queryByRole('region', { name: x.editor.insertHomeBp })).toBeNull()
  expect(screen.queryByRole('button', { name: x.custom.starterHomeBp })).toBeNull()
  expect(global.fetch).not.toHaveBeenCalled()
})

it('asks nothing for a pilot account whose formats do not use it', async () => {
  seed(false)
  render(show())
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(global.fetch).not.toHaveBeenCalled()
  expect(screen.getByText(x.noData)).toBeInTheDocument()
})

it('stops saying "copied" once the reading arrives and the preview no longer matches the clipboard', async () => {
  let answer!: () => void
  global.fetch = jest.fn(() => new Promise((resolve) => {
    answer = () => resolve({ ok: true, json: async () => ({ matches: [{ readingDays: 7, homeBp: WEEK }] }) })
  })) as any
  useOutpatientPrefsStore.getState().update('doc-1', {
    formats: [{
      id: 'f1', name: '門診', tokens: [{ kind: 'text', text: 'O:' }, { kind: 'newline' }, ...starterTokens('homeBp', [])],
      labRule: 'sameDay', missingText: '—', dateStyle: 'monYy', emptyLines: 'omit',
    }],
    activeFormatId: 'f1', handoffMode: 'custom',
  })
  render(show())
  await waitFor(() => expect(global.fetch).toHaveBeenCalled())
  fireEvent.click(screen.getByRole('button', { name: /1 行先不放/ }))
  await screen.findByRole('button', { name: `${x.copied} 門診` })
  expect(mockCopy).toHaveBeenCalledWith('O:')
  answer()
  expect(await screen.findByRole('button', { name: `${x.custom.copy} 門診` })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: `${x.copied} 門診` })).toBeNull()
})

it.each([
  ['a new empty format takes the month date', false, LINE],
  ['a date style the clinician picked is kept', true, 'Mean Home BP 121/77mmHg,71/min (2026/12/23)'],
])('example inside the editor: %s', async (_name, pickFirst, text) => {
  seed()
  render(show())
  await waitFor(() => expect(screen.getByTestId('emr-custom-preview')).toHaveTextContent(LINE))
  fireEvent.click(screen.getByRole('button', { name: x.custom.newFormat }))
  const dialog = within(screen.getByRole('dialog'))
  if (pickFirst) fireEvent.click(dialog.getByRole('button', { name: x.editor.dateYmd }))
  fireEvent.click(dialog.getByRole('button', { name: x.custom.starterHomeBp }))
  expect(dialog.getByText(text)).toBeInTheDocument()
})

it('the example leaves the date style of a format already in use alone', async () => {
  seed(false)
  useOutpatientPrefsStore.getState().update('doc-1', {
    formats: [{ ...useOutpatientPrefsStore.getState().byUser['doc-1'].formats[0], tokens: starterTokens('homeBp', []), dateStyle: 'ymd' }],
  })
  render(show())
  await waitFor(() => expect(screen.getByTestId('emr-custom-preview')).toHaveTextContent('(2026/12/23)'))
  fireEvent.click(screen.getByRole('button', { name: `${x.custom.edit} 門診` }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: x.custom.starterHomeBp }))
  fireEvent.click(dialog.getByRole('button', { name: zhTW.common.save }))
  expect(useOutpatientPrefsStore.getState().byUser['doc-1'].formats[0].dateStyle).toBe('ymd')
})
