// The 北榮 medication-index identity mark moved to @mediprisma/clinical-data
// (shared with the outpatient assistant and vghtpe-ddi-check); this path stays
// for 醫析's existing imports and the index generator.
export {
  hospitalMedicationNameKey,
  VGHTPE_MEDICATION_IDENTITY_URL,
  vghtpeMedicationIdentityExtension,
  hasVghtpeMedicationIdentityCheck,
  VGHTPE_MEDICATION_ATC_CHECK,
  hasVghtpeMedicationAtcCheck,
  vghtpeMedicationIdentityIngredient,
  vghtpeMedicationIdentityCodes,
} from '@mediprisma/clinical-data'
