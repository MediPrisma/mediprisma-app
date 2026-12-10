/**
 * App-side NHI drug terminology enrichment. Moved to @mediprisma/clinical-data
 * ('@mediprisma/clinical-data/enrichment', src/medication/nhi-terminology-enrichment.ts, with the VGH
 * medication index and the NHI drug terminology snapshot), shared with the outpatient assistant's
 * interaction prescan (mediprisma-ai-assistant#435).
 *
 * The package entry carries the 12 MB terminology snapshot, so it is imported here only when a Bundle
 * has a medication the enrichment could act on: Next.js emits it as an async chunk (in the worker, see
 * the worker client) instead of adding it to the initial application JS, as the vendored snapshot was
 * before. A stored chart without such a medication never carries the enrichment tags, so every reload
 * asks again; the pre-check keeps that from loading and parsing the snapshot each time.
 */
import type {
  NhiDrugTerminologyEnrichmentResult,
} from '@mediprisma/clinical-data/enrichment'
import { isNhiDrugCodeSystem, isVghtpeSource } from '@mediprisma/clinical-data'
import { loadNhiDrugTerminologyRows, storedNhiDrugTerminologySnapshotId } from './nhi-drug-terminology-row-store'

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

const WHO_ATC_CODE_SYSTEM = 'http://www.whocc.no/atc'

/**
 * Whether the package could act on this Bundle: a VGH hospital order (index marking), or a
 * MedicationRequest/MedicationStatement — or the Medication it references — coded in an NHI drug
 * code system or WHO ATC. Deliberately looser than the package's own candidate rules (code count,
 * prescription date, ATC format): anything it lets through gets the package's exact decision.
 */
export function mayNeedNhiDrugTerminology(bundle: Record<string, unknown>): boolean {
  const entries: any[] = Array.isArray(bundle.entry) ? bundle.entry : []
  // Same reading as the package: a coding that is not an array has no codes.
  const hasTerminologyCoding = (coding: unknown) => Array.isArray(coding) && coding.some((item: any) =>
    item?.system === WHO_ATC_CODE_SYSTEM || isNhiDrugCodeSystem(item?.system))
  return entries.some((entry) => {
    const resource = entry?.resource
    if (resource?.resourceType === 'Medication') {
      return hasTerminologyCoding(resource.code?.coding)
    }
    if (resource?.resourceType !== 'MedicationRequest' && resource?.resourceType !== 'MedicationStatement') {
      return false
    }
    if (resource.resourceType === 'MedicationRequest' && isVghtpeSource(resource)) return true
    return hasTerminologyCoding(resource.medicationCodeableConcept?.coding)
  })
}

export async function enrichBundleWithNhiDrugTerminology(
  bundle: Record<string, unknown>,
  options: { recordedAt?: string } = {},
): Promise<NhiDrugTerminologyEnrichmentResult> {
  if (!mayNeedNhiDrugTerminology(bundle)) {
    const entries: any[] = Array.isArray(bundle.entry) ? bundle.entry : []
    const medicationRequestCount = entries.filter(
      (entry) => entry?.resource?.resourceType === 'MedicationRequest',
    ).length
    // The package's own not-applicable report for the same Bundle: no request has an NHI code.
    return {
      bundle,
      report: {
        status: 'not-applicable',
        medicationRequestCount,
        eligibleRequestCount: 0,
        linkedRequestCount: 0,
        knowledgeResourceCount: 0,
        atcResolvedCount: 0,
        sourceAtcFallbackCount: 0,
        skipped: { missingNhiDrugCode: medicationRequestCount, ambiguousNhiDrugCode: 0, missingPrescriptionDate: 0 },
        byResolutionStatus: {},
      },
    }
  }
  return await enrichFromRowStore(bundle, options) ?? enrichFromSnapshotModule(bundle, options)
}

async function enrichFromSnapshotModule(
  bundle: Record<string, unknown>,
  options: { recordedAt?: string },
): Promise<NhiDrugTerminologyEnrichmentResult> {
  const { enrichBundleWithNhiDrugTerminology: enrich } = await import('@mediprisma/clinical-data/enrichment')
  return enrich(bundle, options)
}

/**
 * The same enrichment from the rows kept in IndexedDB (#685), without the 12 MB snapshot module.
 * Null whenever the store cannot answer for this build's snapshot — not filled yet, filled from
 * another snapshot, unreadable, or no IndexedDB — and the caller reads the snapshot module instead.
 */
async function enrichFromRowStore(
  bundle: Record<string, unknown>,
  options: { recordedAt?: string },
): Promise<NhiDrugTerminologyEnrichmentResult | null> {
  try {
    const storedId = await storedNhiDrugTerminologySnapshotId()
    if (!storedId) return null
    const { enrichBundleWithNhiDrugTerminologyFromRows, NHI_DRUG_TERMINOLOGY_MANIFEST } =
      await import('@mediprisma/clinical-data/enrichment-rows')
    const snapshotId = NHI_DRUG_TERMINOLOGY_MANIFEST.snapshotId
    if (storedId !== snapshotId) return null
    const result = await enrichBundleWithNhiDrugTerminologyFromRows(
      bundle,
      (codes) => loadNhiDrugTerminologyRows(snapshotId, codes),
      options,
    )
    // 'unavailable' here includes a store that changed or failed mid-read.
    return result.report.status === 'unavailable' ? null : result
  } catch {
    return null
  }
}
