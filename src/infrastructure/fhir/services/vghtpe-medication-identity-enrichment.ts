// Marks each VGH hospital MedicationRequest with its VGH medication index identity. Moved to
// @mediprisma/clinical-data ('@mediprisma/clinical-data/enrichment', src/medication/vghtpe-identity-marking.ts,
// with the index and its generator), shared with the outpatient assistant (mediprisma-ai-assistant#435).
// Loaded only when called, as the index was before.
export async function markVghtpeMedicationIdentities(bundle: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { markVghtpeMedicationIdentities: mark } = await import('@mediprisma/clinical-data/enrichment')
  return mark(bundle)
}
