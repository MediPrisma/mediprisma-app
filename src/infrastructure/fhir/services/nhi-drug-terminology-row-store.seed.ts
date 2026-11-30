// Main-thread side of the NHI drug terminology row store (#685): start the
// worker that fills it. Import and enrichment workers are terminated as soon
// as they answer, so they cannot do this themselves.
import { mayNeedNhiDrugTerminology } from './nhi-drug-terminology-enrichment.service'
import { storedNhiDrugTerminologySnapshotId } from './nhi-drug-terminology-row-store'

// Long enough for the chart that triggered it to finish painting first.
const SEED_DELAY_MS = 3_000

let scheduled = false

/**
 * After a chart that uses the terminology was enriched: fill the store unless
 * it already holds this build's snapshot. At most once per page; a failure is
 * retried on the next page load that needs it.
 */
export function scheduleNhiDrugTerminologyRowStoreSeed(bundle: Record<string, unknown>): void {
  if (scheduled || typeof Worker === 'undefined' || typeof indexedDB === 'undefined') return
  if (!mayNeedNhiDrugTerminology(bundle)) return
  scheduled = true
  setTimeout(() => {
    void (async () => {
      const [{ NHI_DRUG_TERMINOLOGY_MANIFEST }, storedId] = await Promise.all([
        import('@mediprisma/clinical-data/enrichment-rows'),
        storedNhiDrugTerminologySnapshotId(),
      ])
      if (storedId === NHI_DRUG_TERMINOLOGY_MANIFEST.snapshotId) return
      const worker = new Worker(
        new URL('../workers/nhi-drug-terminology-row-store.worker.ts', import.meta.url),
        { type: 'module' },
      )
      worker.onmessage = () => worker.terminate()
      worker.onerror = () => worker.terminate()
    })().catch(() => { /* optional cache; imports keep reading the snapshot module */ })
  }, SEED_DELAY_MS)
}
