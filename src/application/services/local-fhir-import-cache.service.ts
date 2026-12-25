import { scheduleNhiDrugTerminologyRowStoreSeed } from '@/src/infrastructure/fhir/services/nhi-drug-terminology-row-store.seed'

/**
 * Main thread, after an import was enriched: let enrichers prepare whatever
 * makes the next import cheaper. Never awaited and never fails the import.
 * Kept out of local-fhir-import-enrichment.service, which the import worker
 * loads: this side starts workers of its own.
 */
export function prepareNextLocalFhirImport(bundle: Record<string, unknown>): void {
  scheduleNhiDrugTerminologyRowStoreSeed(bundle)
}
