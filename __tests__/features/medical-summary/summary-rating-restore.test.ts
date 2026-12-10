import { ratableRunId } from '@/features/medical-summary/components/SummaryRating'
import { restoreSummaryVersions, useSummaryVersionsStore, type SummaryVersion } from '@/src/application/hooks/medical-summary/summary-versions.store'
import { useAiExecutionDiagnosticsStore } from '@/src/application/stores/ai-execution-diagnostics.store'
import { LocalBundleService } from '@/src/infrastructure/fhir/services/local-bundle.service'
import type { MedicalSummaryResult } from '@/src/core/entities/medical-summary.entity'
import type { AiExecutionDiagnosticRecord } from '@/src/shared/utils/ai-execution-diagnostics'

let mockSaved: unknown = null
jest.mock('@/src/infrastructure/cache/encrypted-session-cache', () => ({
  ...jest.requireActual('@/src/infrastructure/cache/encrypted-session-cache'),
  loadEncryptedCache: jest.fn(async () => mockSaved),
  saveEncryptedCache: jest.fn(async () => undefined),
  removeEncryptedCache: jest.fn(),
}))
jest.mock('@/src/application/providers/language.provider', () => ({ useLanguage: () => ({ t: {}, locale: 'zh-TW' }) }))

// Synthetic only.
const CLOUD_RUN = '11111111-1111-4111-8111-111111111111'
const HOSPITAL_RUN = '22222222-2222-4222-8222-222222222222'
const VIEW = 'import-run::patient::medical::zh-TW'
const version = (id: string, kind: SummaryVersion['kind'], diagnosticRunId: string): SummaryVersion => ({
  id, kind, runId: 'import-run', viewKey: VIEW, slotKey: id, completedAt: 1000, coverage: null, catalog: [],
  result: {
    headline: id,
    generation: { source: 'live', modelId: 'synthetic', modelName: 'synthetic', generatedAt: 1000, diagnosticRunId },
  } as unknown as MedicalSummaryResult,
})
const runRecord = (operationKey: string, runId: string): AiExecutionDiagnosticRecord => ({
  version: 1, id: `${operationKey}-1`, feature: 'medical-summary', operationKey, transport: 'stream',
  modelName: 'synthetic', modelId: 'synthetic', timestamp: new Date(0).toISOString(), prompt: 'SYNTHETIC',
  inputData: null, outputData: '{}', hasError: false, errorMessage: null, status: 'completed',
  technical: { run_id: runId, request_id: crypto.randomUUID(), attempt: 1, lane: 'full', output_chars: 2, last_chunk_ms: 1, parse_state: 'valid' },
})
const selected = () => {
  const state = useSummaryVersionsStore.getState()
  return state.versions.find(v => v.id === state.selected[VIEW])!
}
const ratable = () => ratableRunId(selected().result.generation, useAiExecutionDiagnosticsStore.getState().records)

beforeEach(() => {
  useSummaryVersionsStore.getState().reset()
  useAiExecutionDiagnosticsStore.getState().clearAll()
  jest.spyOn(LocalBundleService, 'getActiveImportId').mockReturnValue('import-1')
})
afterEach(() => jest.restoreAllMocks())

test('versions restored from history after a reload offer no rating', async () => {
  mockSaved = {
    versions: [version('cloud', 'cloud', CLOUD_RUN), version('hospital', 'hospital', HOSPITAL_RUN)],
    selected: { [VIEW]: 'cloud' },
  }
  await restoreSummaryVersions('import-run')
  expect(selected().result.generation).toMatchObject({ source: 'live', diagnosticRunId: CLOUD_RUN })
  expect(ratable()).toBeUndefined()
  useSummaryVersionsStore.getState().select(VIEW, 'hospital')
  expect(ratable()).toBeUndefined()
})

test('switching back to an earlier version generated on this page keeps it ratable', () => {
  const diagnostics = useAiExecutionDiagnosticsStore.getState()
  const versions = useSummaryVersionsStore.getState()
  for (const [key, run] of [['cloud', CLOUD_RUN], ['hospital', HOSPITAL_RUN]] as const) {
    diagnostics.beginSummaryRun(key, run)
    diagnostics.addRecord(runRecord(key, run))
    versions.add(version(key, key, run), versions.epoch)
  }
  expect(ratable()).toBe(CLOUD_RUN)
  useSummaryVersionsStore.getState().select(VIEW, 'hospital')
  expect(ratable()).toBe(HOSPITAL_RUN)
  useSummaryVersionsStore.getState().select(VIEW, 'cloud')
  expect(ratable()).toBe(CLOUD_RUN)
  // Leaving the page drops this page's diagnostics; whatever is restored next is not ratable.
  window.dispatchEvent(new Event('pagehide'))
  expect(ratable()).toBeUndefined()
})

test('a result without a live run is never ratable', () => {
  expect(ratableRunId(undefined, [runRecord('cloud', CLOUD_RUN)])).toBeUndefined()
  expect(ratableRunId({ source: 'pre-generated', diagnosticRunId: CLOUD_RUN } as never, [runRecord('cloud', CLOUD_RUN)])).toBeUndefined()
})
