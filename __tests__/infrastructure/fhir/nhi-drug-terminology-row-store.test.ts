/**
 * NHI drug terminology rows in IndexedDB (#685): once the store holds this
 * build's snapshot, enrichment reads the chart's rows from it and gives the
 * same result without loading the 12 MB snapshot module; in every other state
 * it reads the snapshot module as before.
 */
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import fs from 'node:fs'
import path from 'node:path'
import type * as EnrichmentService from '@/src/infrastructure/fhir/services/nhi-drug-terminology-enrichment.service'
import type * as RowStore from '@/src/infrastructure/fhir/services/nhi-drug-terminology-row-store'

let mockSnapshotEntryLoads = 0
jest.mock('@mediprisma/clinical-data/enrichment', () => {
  mockSnapshotEntryLoads += 1
  return jest.requireActual('@mediprisma/clinical-data/enrichment')
})
jest.mock('@mediprisma/clinical-data/nhi-drug-terminology', () => {
  mockSnapshotEntryLoads += 1
  return jest.requireActual('@mediprisma/clinical-data/nhi-drug-terminology')
})

const recordedAt = '2026-11-30T00:00:00Z'
const fixture = (name: string) => () => JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../e2e/fixtures', name), 'utf8'),
) as Record<string, unknown>
const NHI = 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw'
const prescription = (id: string, code: string, authoredOn: string) => ({ resource: {
  resourceType: 'MedicationRequest', id, status: 'active', intent: 'order', authoredOn,
  medicationCodeableConcept: { coding: [{ system: NHI, code }] },
} })
const charts = {
  'cloud prescriptions with NHI codes': () => ({
    resourceType: 'Bundle',
    type: 'collection',
    entry: [
      prescription('covered', 'AC49322100', '2024-04-01T09:00:00+08:00'),
      prescription('newer-than-snapshot', 'BC24039100', '2027-03-01'),
      prescription('before-the-code-existed', 'BC24039100', '1990-01-01'),
    ],
  }),
  'an already enriched chart': fixture('interaction-bundle.json'),
  'hospital orders beside their cloud copies': fixture('cross-source-prescriptions.json'),
  'a code the snapshot does not have': () => ({
    resourceType: 'Bundle',
    entry: [{ resource: {
      resourceType: 'MedicationRequest', id: 'unknown', authoredOn: '2026-06-01',
      medicationCodeableConcept: { coding: [{ system: NHI, code: 'ZZ99999999' }] },
    } }],
  }),
}

const snapshot = () => jest.requireActual('@mediprisma/clinical-data/nhi-drug-terminology').NHI_DRUG_TERMINOLOGY_SNAPSHOT
const fromSnapshotModule = (bundle: Record<string, unknown>) =>
  jest.requireActual('@mediprisma/clinical-data/enrichment').enrichBundleWithNhiDrugTerminology(bundle, { recordedAt })

async function modules() {
  const service: typeof EnrichmentService = await import('@/src/infrastructure/fhir/services/nhi-drug-terminology-enrichment.service')
  const store: typeof RowStore = await import('@/src/infrastructure/fhir/services/nhi-drug-terminology-row-store')
  return { service, store }
}

// Writing 45,000 rows to fake-indexeddb takes seconds on a CI runner, so the
// filled store is written once and shared by the tests that only read it.
jest.setTimeout(60_000)
let filledStore: IDBFactory
beforeAll(async () => {
  filledStore = globalThis.indexedDB = new IDBFactory()
  const { store } = await modules()
  await store.storeNhiDrugTerminologySnapshot(snapshot())
})

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  jest.resetModules()
  mockSnapshotEntryLoads = 0
})
afterEach(() => jest.restoreAllMocks())

describe('enrichment from the IndexedDB row store', () => {
  it.each(Object.keys(charts) as (keyof typeof charts)[])(
    'gives the snapshot-module result for %s without loading the snapshot module',
    async (name) => {
      globalThis.indexedDB = filledStore
      const { service } = await modules()

      const stored = await service.enrichBundleWithNhiDrugTerminology(charts[name](), { recordedAt })
      expect(mockSnapshotEntryLoads).toBe(0)
      expect(stored).toEqual(await fromSnapshotModule(charts[name]()))
    },
  )

  it('enriches the fixtures for real, so the comparison is not of empty results', async () => {
    const result = await fromSnapshotModule(charts['cloud prescriptions with NHI codes']())
    expect(result.report.status).toBe('enriched')
    expect(result.report.linkedRequestCount).toBeGreaterThan(0)
  })

  it('reads the snapshot module while the store is empty', async () => {
    const { service } = await modules()
    const result = await service.enrichBundleWithNhiDrugTerminology(charts['cloud prescriptions with NHI codes'](), { recordedAt })
    expect(mockSnapshotEntryLoads).toBe(1)
    expect(result.report.status).toBe('enriched')
  })

  it('reads the snapshot module when the store holds another snapshot', async () => {
    const { service, store } = await modules()
    const { manifest, rows } = snapshot()
    await store.storeNhiDrugTerminologySnapshot({ manifest: { ...manifest, snapshotId: 'nhi-drug-terminology-19990101' }, rows: rows.slice(0, 10) })

    const result = await service.enrichBundleWithNhiDrugTerminology(charts['cloud prescriptions with NHI codes'](), { recordedAt })
    expect(mockSnapshotEntryLoads).toBe(1)
    expect(result).toEqual(await fromSnapshotModule(charts['cloud prescriptions with NHI codes']()))
  })

  it('reads the snapshot module when the store cannot be read', async () => {
    globalThis.indexedDB = filledStore
    const { service } = await modules()
    // The snapshot id is still readable; the rows are not.
    const open = indexedDB.open.bind(indexedDB)
    let opens = 0
    jest.spyOn(indexedDB, 'open').mockImplementation((...args) => {
      opens += 1
      if (opens > 1) throw new Error('store closed')
      return open(...args)
    })

    const result = await service.enrichBundleWithNhiDrugTerminology(charts['cloud prescriptions with NHI codes'](), { recordedAt })
    expect(opens).toBeGreaterThan(1)
    expect(mockSnapshotEntryLoads).toBe(1)
    expect(result).toEqual(await fromSnapshotModule(charts['cloud prescriptions with NHI codes']()))
  })

  it('reads the snapshot module without IndexedDB', async () => {
    // @ts-expect-error a browser profile with IndexedDB disabled
    delete globalThis.indexedDB
    const { service } = await modules()
    const result = await service.enrichBundleWithNhiDrugTerminology(charts['cloud prescriptions with NHI codes'](), { recordedAt })
    expect(mockSnapshotEntryLoads).toBe(1)
    expect(result.report.status).toBe('enriched')
  })
})

describe('the row store', () => {
  it('keeps every row of a code with its snapshot index and replaces the previous snapshot whole', async () => {
    const { store } = await modules()
    const { manifest, rows } = snapshot()
    expect(await store.storedNhiDrugTerminologySnapshotId()).toBeNull()

    await store.storeNhiDrugTerminologySnapshot({ manifest: { ...manifest, snapshotId: 'old' }, rows: [rows[0]] })
    await store.storeNhiDrugTerminologySnapshot({ manifest, rows })
    expect(await store.storedNhiDrugTerminologySnapshotId()).toBe(manifest.snapshotId)

    const code = rows[12345][0]
    const expected = rows.flatMap((row: string[], rowIndex: number) => row[0] === code ? [{ row, rowIndex }] : [])
    expect(await store.loadNhiDrugTerminologyRows(manifest.snapshotId, [code, 'ZZ99999999'])).toEqual(expected)
    await expect(store.loadNhiDrugTerminologyRows('old', [code])).rejects.toThrow('another snapshot')
  })
})
