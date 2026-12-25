// FHIR display / prescription helpers shared across features (audit C3 —
// formerly under features/clinical-summary, but ips-export and the
// application-layer context hooks need them too).
export {
  getCodeableConceptText,
  formatDate,
} from './fhir-helpers'

// Moved to @mediprisma/clinical-data (src/medication/localized-text.ts), shared with the outpatient
// assistant's interaction prescan (mediprisma-ai-assistant#435).
export { pickLocalizedText } from '@mediprisma/clinical-data'

/**
 * Locale-aware text resolution for a FHIR CodeableConcept.
 *
 * Used for descriptive labels where the choice should follow the UI
 * language, not the audience — e.g. drug categories ("降血壓藥" /
 * "HYPOTENSIVE AGENTS"). Medical professionals reading a Chinese-language
 * UI still want "降血壓藥" because it's a descriptor, not a technical
 * pharmacology identifier.
 *
 *   locale === 'en' → prefer English coding[].display, fall back to text
 *   locale otherwise (zh-TW / default) → prefer 中文 text, fall back to coding
 *
 * Returns '' when nothing usable is present.
 */
export function pickByLocale(concept: any, locale: string): string {
  if (!concept) return ''
  const text = typeof concept.text === 'string' ? concept.text.trim() : ''
  const coded = concept.coding?.[0]?.display
  const codedStr = typeof coded === 'string' ? coded.trim() : ''
  if (locale === 'en') {
    return codedStr || text || ''
  }
  return text || codedStr || ''
}

/**
 * Medication name sent to AI features.
 *
 * The bridge's `coding[].display` is the canonical English label and proved
 * materially easier for the model to map to ingredients / pharmacologic
 * classes than the localized zh-TW brand name in `text`. Keep this independent
 * of UI locale and audience so summary, insights, safety, and agent tools all
 * see the same drug identifier. Source text remains the fallback for bundles
 * that do not provide an English display.
 */
export function pickAiMedicationName(
  concept: any,
  referenceDisplay?: string,
): string {
  const coded = concept?.coding?.find(
    (coding: any) => typeof coding?.display === 'string' && coding.display.trim().length > 0,
  )?.display?.trim()
  const text = typeof concept?.text === 'string' ? concept.text.trim() : ''
  const reference = typeof referenceDisplay === 'string' ? referenceDisplay.trim() : ''
  return coded || text || reference || ''
}

// Chronic-prescription and drug-identity readers moved to
// @mediprisma/clinical-data, shared with the outpatient assistant and
// vghtpe-ddi-check.
export {
  isChronicPrescription,
  medicationSourceCode,
  medicationClinicalIdentityKey,
} from '@mediprisma/clinical-data'

// Moved to @mediprisma/clinical-data (src/medication/frequency-text.ts): the source-record matching compares frequencies by it.
export { extractFrequencyFromText } from '@mediprisma/clinical-data'
