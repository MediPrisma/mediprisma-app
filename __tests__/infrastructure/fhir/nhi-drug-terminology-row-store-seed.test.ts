/**
 * When the page starts the worker that fills the NHI drug terminology row
 * store (#685): only for a chart that uses the terminology, only while the
 * store does not hold this build's snapshot, and once per page.
 */
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import type * as Seed from '@/src/infrastructure/fhir/services/nhi-drug-terminology-row-store.seed'
import type * as RowStore from '@/src/infrastructure/fhir/services/nhi-drug-terminology-row-store'

const NHI = 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw'
const chart = (coding: unknown[]) => ({
  resourceType: 'Bundle',
  entry: [{ resource: { resourceType: 'MedicationRequest', medicationCodeableConcept: { coding } } }],
})
const coded = chart([{ system: NHI, code: 'AC49322100' }])
const uncoded = chart([])

let workers: { url: string; terminate: jest.Mock }[] = []
async function modules() {
  const seed: typeof Seed = await import('@/src/infrastructure/fhir/services/nhi-drug-terminology-row-store.seed')
  const store: typeof RowStore = await import('@/src/infrastructure/fhir/services/nhi-drug-terminology-row-store')
  return { seed, store }
}
const afterTheDelay = async () => {
  await jest.advanceTimersByTimeAsync(3_000)
  // The store check and the manifest import settle on real IndexedDB tasks.
  jest.useRealTimers()
  await new Promise((resolve) => setTimeout(resolve, 100))
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  jest.resetModules()
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] })
  workers = []
  globalThis.Worker = jest.fn().mockImplementation((url: URL) => {
    const worker = { url: String(url), terminate: jest.fn(), onmessage: null, onerror: null }
    workers.push(worker)
    return worker
  }) as unknown as typeof Worker
})
afterEach(() => {
  jest.useRealTimers()
  // @ts-expect-error jsdom has no Worker of its own
  delete globalThis.Worker
})

describe('scheduling the row store seed', () => {
  it('starts the seed worker once, after the delay, for a chart that uses the terminology', async () => {
    const { seed } = await modules()
    seed.scheduleNhiDrugTerminologyRowStoreSeed(coded)
    seed.scheduleNhiDrugTerminologyRowStoreSeed(coded)
    expect(workers).toHaveLength(0)
    await afterTheDelay()
    expect(workers).toHaveLength(1)
    expect(workers[0].url).toContain('nhi-drug-terminology-row-store.worker')
  })

  it('does not start it for a chart without a coded medication', async () => {
    const { seed } = await modules()
    seed.scheduleNhiDrugTerminologyRowStoreSeed(uncoded)
    await afterTheDelay()
    expect(workers).toHaveLength(0)
  })

  it('does not start it when the store already holds this build\'s snapshot', async () => {
    const { seed, store } = await modules()
    const { NHI_DRUG_TERMINOLOGY_MANIFEST } = await import('@mediprisma/clinical-data/enrichment-rows')
    await store.storeNhiDrugTerminologySnapshot({ manifest: NHI_DRUG_TERMINOLOGY_MANIFEST, rows: [] })
    seed.scheduleNhiDrugTerminologyRowStoreSeed(coded)
    await afterTheDelay()
    expect(workers).toHaveLength(0)
  })

  it('starts it when the store holds an older snapshot', async () => {
    const { seed, store } = await modules()
    await store.storeNhiDrugTerminologySnapshot({ manifest: { snapshotId: 'nhi-drug-terminology-19990101' }, rows: [] })
    seed.scheduleNhiDrugTerminologyRowStoreSeed(coded)
    await afterTheDelay()
    expect(workers).toHaveLength(1)
  })
})

describe('restoring a stored chart', () => {
  it('starts the seed worker for a chart that was enriched before the row store existed', async () => {
    jest.useRealTimers()
    const { LocalBundleService } = await import('@/src/infrastructure/fhir/services/local-bundle.service')
    const { enrichBundleWithNhiDrugTerminology } = await import('@/src/infrastructure/fhir/services/nhi-drug-terminology-enrichment.service')
    const enriched = await enrichBundleWithNhiDrugTerminology({
      resourceType: 'Bundle',
      type: 'collection',
      entry: [
        { resource: { resourceType: 'Patient', id: 'synthetic-patient' } },
        { resource: {
          resourceType: 'MedicationRequest', id: 'mr-1', status: 'active', intent: 'order', authoredOn: '2024-04-01',
          subject: { reference: 'Patient/synthetic-patient' },
          medicationCodeableConcept: { coding: [{ system: NHI, code: 'AC49322100' }] },
        } },
      ],
    })
    expect(enriched.report.status).toBe('enriched')
    await LocalBundleService.save(enriched.bundle, { importId: 'restored-enriched-chart' })

    expect(await LocalBundleService.parseStored()).not.toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 3_300))
    // Only the seed worker: an enriched chart does not go back through the enrichment worker.
    expect(workers.map((worker) => worker.url.split('/').pop())).toEqual(['nhi-drug-terminology-row-store.worker.ts'])
  }, 15_000)
})
