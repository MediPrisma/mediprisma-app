import { BUNDLE_CHANGED_EVENT } from '@/src/shared/utils/reset-on-bundle-change'
import { readLocalBundleOwnDoctor, rememberLocalBundleCapture } from '@/src/infrastructure/fhir/services/local-bundle-capture'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { useImportBundle } from '@/features/import-bundle/hooks/useImportBundle'
import { useAssistantSafetyStore } from '@/src/application/stores/assistant-safety.store'
import { aiReminderEntries } from './detected-issue-reminders.fixture'
import { BundleFileInput } from '@/features/import-bundle/components/BundleFileInput'
import { ProgressiveImportStatus } from '@/features/import-bundle/components/ProgressiveImportStatus'
import { PROGRESSIVE_IMPORT_EVENT, PROGRESSIVE_REQUEST_ATTRIBUTE, PROGRESSIVE_STATUS_MESSAGE, useProgressiveImportStore, completeProgressiveImport, stopProgressiveImport, isProgressiveAutoSummaryBlocked, restoreProgressiveImportStatus, parseProgressiveImportRequest } from '@/src/application/stores/progressive-import.store'

let mockImportId: string | null = null
let mockBundle: any
let mockIncoming: any
const mockGenerateId = jest.fn(() => 'new-import')
const mockSave = jest.fn(async (bundle: any, options: any) => { mockBundle = bundle; mockImportId = options.importId })
const mockPrepare = jest.fn(async () => ({ bundle: mockIncoming }))
const mockInvalidateQueries = jest.fn(async () => {})
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: () => mockInvalidateQueries() }) }))
jest.mock('@/src/application/providers/language.provider', () => ({ useLanguage: () => ({ locale: 'zh-TW' }) }))
jest.mock('@/src/infrastructure/fhir/services/local-bundle.service', () => ({ LocalBundleService: {
  hasData: () => !!mockBundle, load: async () => mockBundle, parse: () => ({}), validateImport: () => ({}), save: (bundle: any, options: any) => mockSave(bundle, options),
  getActiveImportId: () => mockImportId, isDemoData: () => false, getUserEnteredPatientProfile: () => ({ birthDate: '1980-01-01' }),
} }))
jest.mock('@/features/import-bundle/services/local-import-file.service', () => ({ prepareLocalImportFile: () => mockPrepare() }))
let mockLocalIsShown = true
jest.mock('@/src/infrastructure/fhir/client/fhir-client.service', () => ({ shouldUseLocalBundle: () => mockLocalIsShown }))
jest.mock('@/src/infrastructure/cache/encrypted-session-cache', () => ({ purgeAiResultCaches: jest.fn(), purgeExpiredAiResultCaches: jest.fn(), aiResultCacheKey: (...parts: string[]) => parts.join(':'), saveEncryptedCache: jest.fn(async () => {}), removeEncryptedCache: jest.fn() }))
jest.mock('@/src/shared/utils/id.utils', () => ({ generateId: () => mockGenerateId() }))
const bundle = (id = 'patient-a') => ({ resourceType: 'Bundle', entry: [{ resource: { resourceType: 'Patient', id } }] })
beforeEach(() => {
  jest.clearAllMocks(); mockImportId = 'original-import'; mockBundle = bundle(); mockIncoming = bundle()
  mockGenerateId.mockReturnValue('new-import')
  mockInvalidateQueries.mockImplementation(async () => {})
  mockPrepare.mockImplementation(async () => ({ bundle: mockIncoming, originalFhir: new Blob([JSON.stringify(mockIncoming)]) }))
  useProgressiveImportStore.setState({ current: null, initialFailure: null, pendingRunId: null, stoppedRuns: {} })
})

test('supplement replaces the same patient snapshot and returns a committed import id', async () => {
  const { result } = renderHook(() => useImportBundle())
  const committed = jest.fn()
  await act(() => result.current.importFile(new File(['{}'], 'merged.json'), { expectedImportId: 'original-import', onCommitted: committed }))
  expect(mockSave).toHaveBeenCalledTimes(1)
  expect(mockBundle.entry).toHaveLength(1)
  expect(mockSave.mock.calls[0][1].patientProfile).toEqual({ birthDate: '1980-01-01' })
  expect(mockSave.mock.calls[0][1].originalFhir).toBeInstanceOf(Blob)
  expect(committed).toHaveBeenCalledWith('new-import')
  await act(async () => { await expect(result.current.importFile(new File(['{}'], 'replay.json'), { expectedImportId: 'original-import' })).rejects.toThrow('目前資料已變更') })
  expect(mockSave).toHaveBeenCalledTimes(1)
})

test('a different patient is rejected even if the import token matches', async () => {
  mockIncoming = bundle('patient-b')
  const { result } = renderHook(() => useImportBundle())
  await act(async () => { await expect(result.current.importFile(new File(['{}'], 'wrong.json'), { expectedImportId: 'original-import' })).rejects.toThrow('病人資料不符') })
  expect(mockSave).not.toHaveBeenCalled()
})

test('a late old-run stop and obsolete delivery cannot label or block a manually replaced patient chart', async () => {
  mockBundle = bundle('manual-patient-b')
  mockImportId = 'manual-import-b'
  function Workspace() { const { importFile } = useImportBundle(); return <><BundleFileInput importFile={importFile} /><ProgressiveImportStatus /></> }
  render(<Workspace />)
  act(() => window.dispatchEvent(new MessageEvent('message', { source: window, origin: location.origin,
    data: { source: 'medcloud2-extension', type: PROGRESSIVE_STATUS_MESSAGE, version: 1, runId: 'old-run-a', importId: 'old-import-a', phase: 'patient-changed' } })))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(useProgressiveImportStore.getState().current).toBeNull()
  expect(isProgressiveAutoSummaryBlocked()).toBe(false)
  useProgressiveImportStore.setState({ stoppedRuns: { 'old-run-a': 'patient-changed' } })
  const observedBlocking: boolean[] = []
  const unsubscribe = useProgressiveImportStore.subscribe(() => observedBlocking.push(isProgressiveAutoSummaryBlocked()))
  const input = document.querySelector('input')!
  input.setAttribute(PROGRESSIVE_REQUEST_ATTRIBUTE, JSON.stringify({ version: 1, requestId: 'late-delivery', runId: 'old-run-a', stage: 'hospital', expectedImportId: 'old-import-a' }))
  await act(async () => fireEvent.change(input, { target: { files: [new File(['{}'], 'obsolete.json')] } }))
  unsubscribe()
  expect(observedBlocking).not.toContain(true)
  expect(mockPrepare).not.toHaveBeenCalled()
  expect(mockBundle.entry[0].resource.id).toBe('manual-patient-b')
  expect(mockSave).not.toHaveBeenCalled()
})

test('manual import while the supplement is parsing prevents the later write', async () => {
  let release!: (value: any) => void
  mockPrepare.mockImplementation(() => new Promise(resolve => { release = resolve }))
  const { result } = renderHook(() => useImportBundle())
  let importing!: Promise<void>
  act(() => { importing = result.current.importFile(new File(['{}'], 'late.json'), { expectedImportId: 'original-import' }) })
  await waitFor(() => expect(release).toBeDefined())
  mockImportId = 'manually-replaced'
  release({ bundle: mockIncoming })
  await act(async () => { await expect(importing).rejects.toThrow('目前資料已變更') })
  expect(mockSave).not.toHaveBeenCalled()
})

test('cancelling the native transaction during parsing prevents save and returns a failed receipt', async () => {
  let release!: (value: any) => void
  mockPrepare.mockImplementation(() => new Promise(resolve => { release = resolve }))
  const receipts: CustomEvent[] = []
  const receive = (event: Event) => receipts.push(event as CustomEvent)
  window.addEventListener(PROGRESSIVE_IMPORT_EVENT, receive)
  function Workspace() {
    const { importFile } = useImportBundle()
    return <BundleFileInput importFile={importFile} />
  }
  render(<Workspace />)
  const input = document.querySelector('input')!
  input.setAttribute(PROGRESSIVE_REQUEST_ATTRIBUTE, JSON.stringify({ version: 1, requestId: 'cancel-me', runId: 'run-a', stage: 'hospital', expectedImportId: 'original-import' }))
  fireEvent.change(input, { target: { files: [new File(['{}'], 'delayed.json')] } })
  await waitFor(() => expect(release).toBeDefined())
  window.dispatchEvent(new CustomEvent('medcloud:progressive-import-cancelled', { detail: { requestId: 'cancel-me', runId: 'run-a' } }))
  await act(async () => { release({ bundle: mockIncoming }) })
  await waitFor(() => expect(receipts).toHaveLength(1))
  expect(receipts[0].detail).toMatchObject({ requestId: 'cancel-me', runId: 'run-a', ok: false })
  expect(mockSave).not.toHaveBeenCalled()
  expect(mockImportId).toBe('original-import')
  window.removeEventListener(PROGRESSIVE_IMPORT_EVENT, receive)
})

test('initial cloud import cannot overwrite an already populated workspace', async () => {
  const { result } = renderHook(() => useImportBundle())
  await act(async () => { await expect(result.current.importFile(new File(['{}'], 'cloud.json'), { requireEmpty: true })).rejects.toThrow('目前已載入其他資料') })
  expect(mockSave).not.toHaveBeenCalled()
})

test('a failed optional visit request is aborted without blocking the same run final report snapshot', async () => {
  let release!: (value: any) => void
  mockPrepare.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
  const receipts: CustomEvent[] = []
  const receive = (event: Event) => receipts.push(event as CustomEvent)
  window.addEventListener(PROGRESSIVE_IMPORT_EVENT, receive)
  function Workspace() { const { importFile } = useImportBundle(); return <><BundleFileInput importFile={importFile} /><ProgressiveImportStatus /></> }
  render(<Workspace />)
  const input = document.querySelector('input')!
  const request = (requestId: string, stage: string) => {
    input.setAttribute(PROGRESSIVE_REQUEST_ATTRIBUTE, JSON.stringify({ version: 1, requestId, runId: 'run-a', stage, expectedImportId: 'original-import' }))
    fireEvent.change(input, { target: { files: [new File(['{}'], `${stage}.json`)] } })
  }
  request('optional-visits', 'hospital-visits')
  await waitFor(() => expect(release).toBeDefined())
  act(() => window.dispatchEvent(new CustomEvent('medcloud:progressive-import-cancelled', {
    detail: { requestId: 'optional-visits', runId: 'run-a', phase: 'failed' },
  })))
  await act(async () => release({ bundle: mockIncoming }))
  await waitFor(() => expect(receipts).toHaveLength(1))
  expect(receipts[0].detail.ok).toBe(false)
  expect(mockSave).not.toHaveBeenCalled()
  request('final-report', 'hospital')
  await waitFor(() => expect(receipts).toHaveLength(2))
  expect(receipts[1].detail).toMatchObject({ requestId: 'final-report', ok: true, importId: 'new-import' })
  expect(mockSave).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('status')).toHaveTextContent('已載入院內門診資料')
  window.removeEventListener(PROGRESSIVE_IMPORT_EVENT, receive)
})

test('an App-detected patient mismatch emits a typed failure and leaves a persistent patient warning', async () => {
  mockIncoming = bundle('patient-b')
  useProgressiveImportStore.setState({ current: { runId: 'run-a', importId: 'original-import', phase: 'loaded' } })
  const receipts = jest.fn()
  window.addEventListener(PROGRESSIVE_IMPORT_EVENT, receipts)
  function Workspace() { const { importFile } = useImportBundle(); return <><BundleFileInput importFile={importFile} /><ProgressiveImportStatus /></> }
  render(<Workspace />)
  const input = document.querySelector('input')!
  input.setAttribute(PROGRESSIVE_REQUEST_ATTRIBUTE, JSON.stringify({ version: 1, requestId: 'wrong-patient', runId: 'run-a', stage: 'hospital', expectedImportId: 'original-import' }))
  fireEvent.change(input, { target: { files: [new File(['{}'], 'wrong.json')] } })
  await screen.findByRole('alert')
  expect(screen.getByRole('alert')).toHaveTextContent('畫面仍為先前病人資料')
  expect(receipts.mock.calls[0][0].detail).toMatchObject({ ok: false, errorCode: 'PATIENT_HIS_MISMATCH' })
  expect(mockSave).not.toHaveBeenCalled()
  expect(isProgressiveAutoSummaryBlocked()).toBe(true)
  window.removeEventListener(PROGRESSIVE_IMPORT_EVENT, receipts)
})

test('a same-run privacy stop aborts a pending import even when the injected cancel event never arrives', async () => {
  let release!: (value: any) => void
  mockPrepare.mockImplementation(() => new Promise(resolve => { release = resolve }))
  function Workspace() { const { importFile } = useImportBundle(); return <BundleFileInput importFile={importFile} /> }
  render(<Workspace />)
  const input = document.querySelector('input')!
  input.setAttribute(PROGRESSIVE_REQUEST_ATTRIBUTE, JSON.stringify({ version: 1, requestId: 'pending', runId: 'run-a', stage: 'hospital', expectedImportId: 'original-import' }))
  fireEvent.change(input, { target: { files: [new File(['{}'], 'pending.json')] } })
  await waitFor(() => expect(release).toBeDefined())
  act(() => stopProgressiveImport('run-a', 'privacy-stale'))
  await act(async () => { release({ bundle: mockIncoming }) })
  expect(mockSave).not.toHaveBeenCalled()
  expect(mockImportId).toBe('original-import')
})

test.each([['privacy-stale', '隱私設定已變更'], ['patient-changed', '來源病人已變更']] as const)(
  'a %s notice is visible during post-commit query refresh before the final receipt', async (phase, text) => {
  let refresh!: () => void
  mockInvalidateQueries.mockImplementation(() => new Promise<void>(resolve => { refresh = resolve }))
  useProgressiveImportStore.setState({ current: { runId: 'run-a', importId: 'original-import', phase: 'reports-pending' } })
  function Workspace() { const { importFile } = useImportBundle(); return <><BundleFileInput importFile={importFile} /><ProgressiveImportStatus /></> }
  render(<Workspace />)
  const input = document.querySelector('input')!
  input.setAttribute(PROGRESSIVE_REQUEST_ATTRIBUTE, JSON.stringify({ version: 1, requestId: 'committed', runId: 'run-a', stage: 'hospital', expectedImportId: 'original-import' }))
  fireEvent.change(input, { target: { files: [new File(['{}'], 'final.json')] } })
  await waitFor(() => expect(refresh).toBeDefined())
  expect(mockImportId).toBe('new-import')
  act(() => window.dispatchEvent(new MessageEvent('message', { source: window, origin: location.origin,
    data: { source: 'medcloud2-extension', type: PROGRESSIVE_STATUS_MESSAGE, version: 1, runId: 'run-a', importId: 'original-import', phase } })))
  expect(screen.getByText(new RegExp(text))).toBeVisible()
  expect(useProgressiveImportStore.getState().current).toMatchObject({ importId: 'new-import', phase })
  expect(isProgressiveAutoSummaryBlocked()).toBe(true)
  await act(async () => { refresh() })
  await screen.findByText(new RegExp(text))
  expect(useProgressiveImportStore.getState().current).toMatchObject({ importId: 'new-import', phase })
  expect(isProgressiveAutoSummaryBlocked()).toBe(true)
})

test('a retained visit snapshot explicitly distinguishes failed reports from an ordinary partial import', () => {
  completeProgressiveImport({ version: 1, requestId: 'report-error', runId: 'run-a', stage: 'hospital-reports-failed', expectedImportId: 'original-import', partial: true }, 'original-import')
  render(<ProgressiveImportStatus />)
  expect(screen.getByRole('status')).toHaveTextContent('檢查驗報告未完整載入')
})

test('duplicate failure notifications preserve loaded visits and explicit invalidation reasons', () => {
  completeProgressiveImport({ version: 1, requestId: 'visits', runId: 'run-a', stage: 'hospital-visits', expectedImportId: 'previous' }, 'original-import')
  stopProgressiveImport('run-a', 'failed')
  stopProgressiveImport('run-a', 'failed')
  expect(useProgressiveImportStore.getState().current?.phase).toBe('reports-failed')
  // A late positive receipt must keep the failure while preserving the actual
  // coverage of the snapshot that did commit.
  completeProgressiveImport({ version: 1, requestId: 'late', runId: 'run-a', stage: 'hospital-visits', expectedImportId: 'previous' }, 'original-import')
  expect(useProgressiveImportStore.getState().current?.phase).toBe('reports-failed')
  stopProgressiveImport('run-a', 'patient-changed')
  stopProgressiveImport('run-a', 'failed')
  expect(useProgressiveImportStore.getState().current?.phase).toBe('patient-changed')
  expect(isProgressiveAutoSummaryBlocked()).toBe(true)
})

test.each(['patient-changed', 'privacy-stale'] as const)('late cancellation cannot downgrade a %s warning, including after reload', phase => {
  completeProgressiveImport({ version: 1, requestId: 'safety', runId: 'run-a', stage: 'hospital' }, 'original-import')
  stopProgressiveImport('run-a', phase)
  stopProgressiveImport('run-a', 'cancelled')
  stopProgressiveImport('run-a', 'failed')
  expect(useProgressiveImportStore.getState().current?.phase).toBe(phase)
  const saved = sessionStorage.getItem('mediprisma:progressive-status-v1')!
  useProgressiveImportStore.setState({ current: null, pendingRunId: null, stoppedRuns: {} })
  sessionStorage.setItem('mediprisma:progressive-status-v1', saved)
  render(<ProgressiveImportStatus />)
  expect(useProgressiveImportStore.getState().current?.phase).toBe(phase)
  expect(screen.getByText(phase === 'patient-changed' ? /來源病人已變更/ : /隱私設定已變更/)).toBeVisible()
})

test('failure after a complete import does not claim that no hospital records loaded', () => {
  completeProgressiveImport({ version: 1, requestId: 'final', runId: 'run-a', stage: 'hospital', expectedImportId: 'previous' }, 'original-import')
  stopProgressiveImport('run-a', 'failed')
  stopProgressiveImport('run-a', 'failed')
  render(<ProgressiveImportStatus />)
  expect(screen.getByRole('status')).toHaveTextContent('畫面保留先前已載入資料')
})

test('native input acknowledges only its own committed transaction and displays loaded state', async () => {
  const receipt = jest.fn()
  window.addEventListener(PROGRESSIVE_IMPORT_EVENT, receipt)
  const importFile = jest.fn(async (_file, options) => options.onCommitted('new-import'))
  render(<><BundleFileInput importFile={importFile} /><ProgressiveImportStatus /></>)
  const input = document.querySelector('input')!
  input.setAttribute(PROGRESSIVE_REQUEST_ATTRIBUTE, JSON.stringify({ version: 1, requestId: 'request-a', runId: 'run-a', stage: 'hospital', expectedImportId: 'original-import' }))
  fireEvent.change(input, { target: { files: [new File(['{}'], 'merged.json')] } })
  await screen.findByText('已載入院內門診資料')
  expect((receipt.mock.calls[0][0] as CustomEvent).detail).toMatchObject({ requestId: 'request-a', runId: 'run-a', ok: true, importId: 'new-import' })
  expect(input.hasAttribute(PROGRESSIVE_REQUEST_ATTRIBUTE)).toBe(false)
  window.removeEventListener(PROGRESSIVE_IMPORT_EVENT, receipt)
})

test('three native imports show cloud, visits-pending and reports-loaded without duplicating visit resources', async () => {
  mockBundle = null; mockImportId = null
  let revision = 0
  mockGenerateId.mockImplementation(() => `import-${++revision}`)
  function Workspace() {
    const { importFile } = useImportBundle()
    return <><BundleFileInput importFile={importFile} /><ProgressiveImportStatus /></>
  }
  render(<Workspace />)
  const input = document.querySelector('input')!
  const send = async (stage: string, resources: any[], expectedImportId?: string) => {
    mockIncoming = { ...bundle(), entry: [...bundle().entry, ...resources.map(resource => ({ resource }))] }
    input.setAttribute(PROGRESSIVE_REQUEST_ATTRIBUTE, JSON.stringify({ version: 1, runId: 'same-run', requestId: `request-${stage}`, stage, expectedImportId }))
    await act(async () => { fireEvent.change(input, { target: { files: [new File(['{}'], `${stage}.json`)] } }) })
  }
  await send('cloud', [])
  expect(screen.getByRole('status')).toHaveTextContent('雲端資料已載入，院內門診資料擷取中')
  const visits = [
    { resourceType: 'Encounter', id: 'visit-a', subject: { reference: 'Patient/patient-a' } },
    { resourceType: 'DocumentReference', id: 'soap-a', subject: { reference: 'Patient/patient-a' } },
    { resourceType: 'MedicationRequest', id: 'medication-a', subject: { reference: 'Patient/patient-a' } },
    { resourceType: 'ServiceRequest', id: 'order-a', subject: { reference: 'Patient/patient-a' } },
  ]
  await send('hospital-visits', visits, 'import-1')
  expect(screen.getByRole('status')).toHaveTextContent('門診資料已載入，檢查驗報告擷取中')
  expect(mockBundle.entry).toHaveLength(5)
  await send('hospital', [...visits, { resourceType: 'Observation', id: 'result-a', subject: { reference: 'Patient/patient-a' } }], 'import-2')
  expect(screen.getByRole('status')).toHaveTextContent('已載入院內門診資料')
  expect(mockSave).toHaveBeenCalledTimes(3)
  expect(mockBundle.entry).toHaveLength(6)
  expect(new Set(mockBundle.entry.map((entry: any) => `${entry.resource.resourceType}/${entry.resource.id}`)).size).toBe(6)
  expect(mockBundle.entry.filter((entry: any) => entry.resource.resourceType === 'Patient')).toHaveLength(1)
})

test('report failure preserves the loaded visit state and ignores a failure from another run', () => {
  useProgressiveImportStore.setState({ current: { runId: 'same-run', importId: 'original-import', phase: 'reports-pending' } })
  render(<ProgressiveImportStatus />)
  const fail = (runId: string) => act(() => window.dispatchEvent(new MessageEvent('message', { source: window, origin: location.origin,
    data: { source: 'medcloud2-extension', type: PROGRESSIVE_STATUS_MESSAGE, version: 1, runId, importId: 'original-import', phase: 'failed' } })))
  fail('another-run')
  expect(screen.getByRole('status')).toHaveTextContent('檢查驗報告擷取中')
  fail('same-run')
  expect(screen.getByRole('status')).toHaveTextContent('已載入的門診資料可繼續使用；檢查驗報告未完整載入')
  expect(mockBundle).toEqual(bundle())
})

test.each([
  ['patient-changed', '畫面仍為先前病人資料'], ['privacy-stale', '畫面資料沿用先前設定'], ['cancelled', '擷取已取消'],
] as const)('a %s notification before the first receipt survives commit and blocks automatic summary', (phase, text) => {
  mockBundle = null; mockImportId = null
  render(<ProgressiveImportStatus />)
  act(() => window.dispatchEvent(new MessageEvent('message', { source: window, origin: location.origin,
    data: { source: 'medcloud2-extension', type: PROGRESSIVE_STATUS_MESSAGE, version: 1, runId: 'early-stop', importId: '', phase } })))
  act(() => {
    mockImportId = 'accepted-cloud'
    completeProgressiveImport({ version: 1, requestId: 'early-receipt', runId: 'early-stop', stage: 'cloud' }, 'accepted-cloud')
  })
  const banner = screen.getByRole(phase === 'patient-changed' ? 'alert' : 'status')
  expect(banner).toHaveTextContent(text)
  expect(banner).not.toHaveTextContent('可繼續使用')
  expect(isProgressiveAutoSummaryBlocked()).toBe(true)
})

test.each(['failed', 'cancelled', 'patient-changed', 'privacy-stale', 'source-unavailable'] as const)('a terminal %s for the same run is accepted after commit but before the extension receives its new import id', phase => {
  useProgressiveImportStore.setState({ current: { runId: 'same-run', importId: 'original-import', phase: 'loaded' } })
  render(<ProgressiveImportStatus />)
  act(() => window.dispatchEvent(new MessageEvent('message', { source: window, origin: location.origin,
    data: { source: 'medcloud2-extension', type: PROGRESSIVE_STATUS_MESSAGE, version: 1, runId: 'same-run', importId: 'older-snapshot', phase } })))
  expect(useProgressiveImportStore.getState().current?.phase).toBe(phase === 'failed' ? 'update-failed' : phase)
  expect(mockImportId).toBe('original-import')
})

test('a late terminal message cannot change the status of a manually replaced chart', () => {
  useProgressiveImportStore.setState({ current: { runId: 'same-run', importId: 'original-import', phase: 'loaded' } })
  render(<ProgressiveImportStatus />)
  mockImportId = 'manual-import'
  act(() => window.dispatchEvent(new MessageEvent('message', { source: window, origin: location.origin,
    data: { source: 'medcloud2-extension', type: PROGRESSIVE_STATUS_MESSAGE, version: 1, runId: 'same-run', importId: 'older-snapshot', phase: 'patient-changed' } })))
  expect(useProgressiveImportStore.getState().current?.phase).toBe('loaded')
})

test.each(['patient-changed', 'privacy-stale', 'reports-pending', 'loaded'] as const)('reload restores %s coverage only for its own active chart', phase => {
  useProgressiveImportStore.setState({ current: { runId: 'same-run', importId: 'original-import', phase } })
  const saved = sessionStorage.getItem('mediprisma:progressive-status-v1')!
  useProgressiveImportStore.setState({ current: null, pendingRunId: null, stoppedRuns: {} })
  sessionStorage.setItem('mediprisma:progressive-status-v1', saved)
  restoreProgressiveImportStatus('original-import')
  expect(useProgressiveImportStore.getState().current?.phase).toBe(phase === 'reports-pending' ? 'reports-failed' : phase)
  expect(isProgressiveAutoSummaryBlocked()).toBe(['patient-changed', 'privacy-stale'].includes(phase))
  useProgressiveImportStore.setState({ current: null })
  sessionStorage.setItem('mediprisma:progressive-status-v1', saved)
  restoreProgressiveImportStatus('another-import')
  expect(useProgressiveImportStore.getState().current).toBeNull()
  expect(sessionStorage.getItem('mediprisma:progressive-status-v1')).toBeNull()
})


test('a stopped initial capture shows an empty-workspace notice without claiming loaded records', () => {
  mockImportId = null; mockBundle = null
  render(<ProgressiveImportStatus />)
  act(() => useProgressiveImportStore.setState({ pendingRunId: 'first-cloud' }))
  act(() => stopProgressiveImport('first-cloud', 'patient-changed'))
  act(() => useProgressiveImportStore.setState({ pendingRunId: null }))
  expect(screen.getByRole('alert')).toHaveTextContent('資料尚未載入，擷取已停止（來源病人已變更）')
  expect(screen.getByRole('alert')).not.toHaveTextContent('畫面仍為先前病人資料')
  expect(useProgressiveImportStore.getState().current).toBeNull()
  mockImportId = 'manual-next'; mockBundle = bundle()
  act(() => window.dispatchEvent(new Event(BUNDLE_CHANGED_EVENT)))
  expect(screen.queryByRole('alert')).toBeNull()
})


test('continuation persists retained history before waiting for query refresh', async () => {
  const { useSummaryVersionsStore } = await import('@/src/application/hooks/medical-summary/summary-versions.store')
  const cache = await import('@/src/infrastructure/cache/encrypted-session-cache')
  useSummaryVersionsStore.getState().reset()
  useSummaryVersionsStore.getState().add({ id: 'saved-cloud', viewKey: 'run::patient-a::medical::zh-TW', runId: 'run', slotKey: 'cloud', kind: 'cloud', completedAt: 1,
    result: { headline: 'saved' } as any, coverage: null, catalog: [] }, useSummaryVersionsStore.getState().epoch)
  let release!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve })
  mockInvalidateQueries.mockImplementation(() => waiting)
  const { result } = renderHook(() => useImportBundle())
  let importing!: Promise<void>
  act(() => { importing = result.current.importFile(new File(['{}'], 'supplement.json'), { expectedImportId: 'original-import', progressiveRunId: 'run' }) })
  await waitFor(() => expect(mockInvalidateQueries).toHaveBeenCalled())
  expect(cache.saveEncryptedCache).toHaveBeenCalledWith('summary-versions-v1:history:new-import', expect.objectContaining({ versions: expect.arrayContaining([expect.objectContaining({ id: 'saved-cloud' })]) }), expect.any(Function))
  await act(async () => { release(); await importing })
  useSummaryVersionsStore.getState().reset()
})

describe('cloud-only reason', () => {
  const request = (extra: Record<string, unknown>) => JSON.stringify({ version: 1, requestId: 'final', runId: 'run-a', stage: 'cloud-only', expectedImportId: 'original-import', partial: true, ...extra })

  test('an older extension without a reason keeps the generic cloud-only text', () => {
    completeProgressiveImport(parseProgressiveImportRequest(request({}))!, 'original-import')
    render(<ProgressiveImportStatus />)
    expect(screen.getByRole('status')).toHaveTextContent(/^雲端資料可繼續使用；院內門診資料未載入。$/)
  })

  test('a known reason is shown after the cloud-only text', () => {
    completeProgressiveImport(parseProgressiveImportRequest(request({ reason: 'HIS_LOGIN_REQUIRED' }))!, 'original-import')
    render(<ProgressiveImportStatus />)
    expect(screen.getByRole('status')).toHaveTextContent('雲端資料可繼續使用；院內門診資料未載入。（北榮登入可能過期，請重新登入北榮後再取得）')
  })

  test.each(['HIS_BUSY', 'HIS_SESSION_BLOCKED', 'PATIENT_HIS_MISMATCH', 'OUTPATIENT_CAPTURE_FAILED', 'HIS_TIMEOUT', 'INVALID_HIS_RESULT', 'HIS_PATIENT_SELECTION_REQUIRED'])('%s has its own explanation', reason => {
    completeProgressiveImport(parseProgressiveImportRequest(request({ reason }))!, 'original-import')
    render(<ProgressiveImportStatus />)
    expect(screen.getByRole('status').textContent).toMatch(/^雲端資料可繼續使用；院內門診資料未載入。（.+）$/)
  })

  test.each([['unknown code', 'HIS_SOMETHING_NEW'], ['free text', '北榮登入過期'], ['non-string', 7]])('an %s reason is dropped without rejecting the import', (_label, reason) => {
    const parsed = parseProgressiveImportRequest(request({ reason }))
    expect(parsed).toMatchObject({ stage: 'cloud-only' })
    expect(parsed).not.toHaveProperty('reason')
  })

  test.each([
    ['HIS_PATIENT_SELECTION_REQUIRED', '（北榮查不到相符的病人或有多筆，請在北榮手動選定病人後再取得）'],
    ['HIS_BUSY', '（北榮暫時無法完成病人身分核對，請稍後重新取得）'],
  ])('%s explains what to do', (reason, text) => {
    completeProgressiveImport(parseProgressiveImportRequest(request({ reason }))!, 'original-import')
    render(<ProgressiveImportStatus />)
    expect(screen.getByRole('status')).toHaveTextContent(`雲端資料可繼續使用；院內門診資料未載入。${text}`)
  })

  test('a reason on a non-cloud-only stage is dropped', () => {
    expect(parseProgressiveImportRequest(request({ stage: 'hospital', reason: 'HIS_TIMEOUT' }))).not.toHaveProperty('reason')
  })

  test('a request over 1024 characters is rejected', () => {
    expect(parseProgressiveImportRequest(request({ reason: 'HIS_TIMEOUT', pad: 'x'.repeat(1024) }))).toBeNull()
  })

  test('the reason survives a reload, and a later stop shows the stop text instead', () => {
    completeProgressiveImport(parseProgressiveImportRequest(request({ reason: 'HIS_TIMEOUT' }))!, 'original-import')
    const saved = sessionStorage.getItem('mediprisma:progressive-status-v1')!
    useProgressiveImportStore.setState({ current: null, pendingRunId: null, stoppedRuns: {} })
    sessionStorage.setItem('mediprisma:progressive-status-v1', saved)
    const { unmount } = render(<ProgressiveImportStatus />)
    expect(screen.getByRole('status')).toHaveTextContent('（北榮擷取逾時')
    unmount()
    act(() => stopProgressiveImport('run-a', 'patient-changed'))
    render(<ProgressiveImportStatus />)
    expect(screen.getByRole('alert')).not.toHaveTextContent('北榮擷取逾時')
  })

  test('a tampered stored reason is discarded on reload', () => {
    sessionStorage.setItem('mediprisma:progressive-status-v1', JSON.stringify({ runId: 'run-a', importId: 'original-import', stage: 'cloud-only', phase: 'failed', reason: '<b>x</b>' }))
    render(<ProgressiveImportStatus />)
    expect(screen.queryByRole('status')).toBeNull()
  })
})

test('the cloud-only reason is handed to the import for capture telemetry', async () => {
  const importFile = jest.fn(async (_file, options) => options.onCommitted('new-import'))
  render(<BundleFileInput importFile={importFile} />)
  const input = document.querySelector('input')!
  input.setAttribute(PROGRESSIVE_REQUEST_ATTRIBUTE, JSON.stringify({ version: 1, requestId: 'request-a', runId: 'run-a', stage: 'cloud-only', expectedImportId: 'original-import', reason: 'HIS_BUSY' }))
  fireEvent.change(input, { target: { files: [new File(['{}'], 'cloud.json')] } })
  await waitFor(() => expect(importFile).toHaveBeenCalled())
  expect(importFile.mock.calls[0][1]).toMatchObject({ progressiveStage: 'cloud-only', progressiveReason: 'HIS_BUSY' })
})

test('each progressive stage keeps the viewing doctor code only when its own input carried the hand-off mark', async () => {
  const OWN = { system: 'https://github.com/voho0000/EHR-FHIR-BRIDGE/CodeSystem/own-doctor-id', code: 'DOC1234A' }
  mockBundle = null; mockImportId = null
  let revision = 0
  mockGenerateId.mockImplementation(() => `import-${++revision}`)
  function Workspace() {
    const { importFile } = useImportBundle()
    return <BundleFileInput importFile={importFile} />
  }
  render(<Workspace />)
  const input = document.querySelector('input')!
  const send = async (stage: string, tagged: boolean, marked: boolean, expectedImportId?: string) => {
    mockIncoming = { ...bundle(), ...(tagged ? { meta: { tag: [OWN] } } : {}) }
    input.setAttribute(PROGRESSIVE_REQUEST_ATTRIBUTE, JSON.stringify({ version: 1, runId: 'same-run', requestId: `request-${stage}`, stage, expectedImportId }))
    if (marked) input.setAttribute('data-vghtpe-viewer-handoff', '')
    await act(async () => { fireEvent.change(input, { target: { files: [new File(['{}'], `${stage}.json`)] } }) })
    act(() => rememberLocalBundleCapture(mockBundle))
  }
  // The cloud-only snapshot has no code; marked or not, nobody is the viewer.
  await send('cloud', false, true)
  expect(mockSave).toHaveBeenCalledTimes(1)
  expect(readLocalBundleOwnDoctor()).toBeNull()
  // A marked later stage carrying the code: it stays, and 上次門診 knows the viewer.
  await send('hospital-visits', true, true, 'import-1')
  expect(mockBundle.meta.tag).toEqual([OWN])
  expect(readLocalBundleOwnDoctor()).toBe('DOC1234A')
  // An unmarked stage replaces the whole snapshot, and its code is dropped with it.
  await send('hospital', true, false, 'import-2')
  expect(mockSave).toHaveBeenCalledTimes(3)
  expect(mockBundle.meta.tag).toEqual([])
  expect(readLocalBundleOwnDoctor()).toBeNull()
  expect(input.hasAttribute('data-vghtpe-viewer-handoff')).toBe(false)
  act(() => rememberLocalBundleCapture(null))
})

describe('AI reminders carried in the Bundle (#823)', () => {
  const today = new Date().toISOString()
  const withReminders = (id = 'patient-a') => ({ ...bundle(id), entry: [...bundle(id).entry, ...aiReminderEntries(id, today)] })
  beforeEach(() => { useAssistantSafetyStore.getState().clear(); mockLocalIsShown = true })
  afterAll(() => { mockLocalIsShown = true })

  test('a local file imported beside a SMART record shows none, though its patient id is the same', async () => {
    // The SMART record stays on screen; the local Bundle's patient is another source's.
    mockBundle = null; mockImportId = null; mockLocalIsShown = false
    useAssistantSafetyStore.getState().set('patient-a', [{ text: '舊的', why: '', severity: 'low', drugs: [], evidence: [], unchecked: false }])
    render(<Workspace />)
    mockIncoming = withReminders('patient-a')
    await act(async () => { fireEvent.change(document.querySelector('input')!, { target: { files: [new File(['{}'], 'local.json')] } }) })
    expect(mockSave).toHaveBeenCalledTimes(1)
    expect(useAssistantSafetyStore.getState().items).toEqual([])
  })

  function Workspace() {
    const { importFile } = useImportBundle()
    return <BundleFileInput importFile={importFile} />
  }

  test('a progressive import shows those of its latest stage, after the stage has replaced the record', async () => {
    mockBundle = null; mockImportId = null
    let revision = 0
    mockGenerateId.mockImplementation(() => `import-${++revision}`)
    render(<Workspace />)
    const input = document.querySelector('input')!
    const send = async (stage: string, incoming: any, expectedImportId?: string) => {
      mockIncoming = incoming
      input.setAttribute(PROGRESSIVE_REQUEST_ATTRIBUTE, JSON.stringify({ version: 1, runId: 'same-run', requestId: `request-${stage}`, stage, expectedImportId }))
      await act(async () => { fireEvent.change(input, { target: { files: [new File(['{}'], `${stage}.json`)] } }) })
    }
    await send('cloud', bundle())
    expect(useAssistantSafetyStore.getState().items).toEqual([])
    // The 院內 stage brings them; each stage's own Bundle-changed clear runs before they are kept.
    await send('hospital-visits', withReminders(), 'import-1')
    expect(useAssistantSafetyStore.getState().patientId).toBe('patient-a')
    expect(useAssistantSafetyStore.getState().items.map((item) => item.severity)).toEqual(['high', 'medium'])
    // The final stage's Bundle decides: one without them leaves none.
    await send('hospital', bundle(), 'import-2')
    expect(useAssistantSafetyStore.getState().items).toEqual([])
  })

  test('「在醫析開啟」 shows them, and another patient opened afterwards does not', async () => {
    mockBundle = null; mockImportId = null
    render(<Workspace />)
    const input = document.querySelector('input')!
    mockIncoming = withReminders()
    input.setAttribute('data-vghtpe-viewer-handoff', '')
    await act(async () => { fireEvent.change(input, { target: { files: [new File(['{}'], 'handoff.json')] } }) })
    expect(useAssistantSafetyStore.getState().patientId).toBe('patient-a')
    expect(useAssistantSafetyStore.getState().items).toHaveLength(2)

    mockIncoming = bundle('patient-b')
    await act(async () => { fireEvent.change(input, { target: { files: [new File(['{}'], 'next.json')] } }) })
    expect(useAssistantSafetyStore.getState().items).toEqual([])
  })
})
