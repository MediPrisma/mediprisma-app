/// <reference lib="webworker" />

// Writes the NHI drug terminology snapshot's rows to IndexedDB (#685), once
// per snapshot and browser profile. The 12 MB snapshot module is loaded here,
// off the main thread, so that later imports need not load it at all.

declare const self: DedicatedWorkerGlobalScope

void Promise.all([
  import('@mediprisma/clinical-data/nhi-drug-terminology'),
  import('../services/nhi-drug-terminology-row-store'),
])
  .then(async ([{ NHI_DRUG_TERMINOLOGY_SNAPSHOT }, { storeNhiDrugTerminologySnapshot }]) => {
    await storeNhiDrugTerminologySnapshot(NHI_DRUG_TERMINOLOGY_SNAPSHOT)
    self.postMessage({ type: 'stored' })
  })
  // The store is an optimisation: without it imports read the snapshot module as before.
  .catch(() => self.postMessage({ type: 'failed' }))

export {}
