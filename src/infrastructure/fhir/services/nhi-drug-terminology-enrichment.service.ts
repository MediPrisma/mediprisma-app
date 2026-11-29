/**
 * App-side NHI drug terminology enrichment. Moved to @mediprisma/clinical-data
 * ('@mediprisma/clinical-data/enrichment', src/medication/nhi-terminology-enrichment.ts, with the VGH
 * medication index and the NHI drug terminology snapshot), shared with the outpatient assistant's
 * interaction prescan (mediprisma-ai-assistant#435).
 *
 * The package entry carries the 12 MB terminology snapshot, so it is imported here only when a Bundle
 * is enriched: Next.js emits it as an async chunk (in the worker, see the worker client) instead of
 * adding it to the initial application JS, as the vendored snapshot was before.
 */
import type {
  NhiDrugTerminologyEnrichmentResult,
} from '@mediprisma/clinical-data/enrichment'

export type {
  NhiDrugTerminologyEnrichmentReport,
  NhiDrugTerminologyEnrichmentResult,
} from '@mediprisma/clinical-data/enrichment'
export {
  isNhiDrugCodeSystem,
  NHI_DRUG_CODE_SYSTEMS,
  NHI_DRUG_ENRICHMENT_POLICY_TAG_SYSTEM,
  NHI_DRUG_ENRICHMENT_POLICY_VERSION,
} from '@mediprisma/clinical-data'

export async function enrichBundleWithNhiDrugTerminology(
  bundle: Record<string, unknown>,
  options: { recordedAt?: string } = {},
): Promise<NhiDrugTerminologyEnrichmentResult> {
  const { enrichBundleWithNhiDrugTerminology: enrich } = await import('@mediprisma/clinical-data/enrichment')
  return enrich(bundle, options)
}
