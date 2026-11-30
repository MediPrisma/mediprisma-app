export const MEDCLOUD_FHIR_BASE = 'https://cloud-wildcatch.invalid/fhir'

// URLs the medication readers in @mediprisma/clinical-data use (ATC level 3,
// source drug class, care setting, a 慢連箋 fill's dispense day) live there.
export {
  MEDCLOUD_ATC_LEVEL_3_URL,
  MEDCLOUD_SOURCE_DRUG_CLASS_URL,
  MEDCLOUD_SOURCE_SETTING_URL,
  MEDCLOUD_REFILL_DISPENSE_DAY_URL,
} from '@mediprisma/clinical-data'

export const MEDCLOUD_SINGLE_PRESCRIPTION_REMAINING_DAYS_URL =
  `${MEDCLOUD_FHIR_BASE}/StructureDefinition/medcloud-single-prescription-remaining-days`

export const MEDCLOUD_RELATED_REMAINING_SUMMARY_URL =
  `${MEDCLOUD_FHIR_BASE}/StructureDefinition/medcloud-related-medication-remaining-summary`

export const MEDCLOUD_REMAINING_SUMMARY_EXTENSION_URL =
  `${MEDCLOUD_FHIR_BASE}/StructureDefinition/medcloud-medication-remaining-summary`

export const MEDCLOUD_BASIC_RESOURCE_TYPE_SYSTEM =
  `${MEDCLOUD_FHIR_BASE}/CodeSystem/medcloud-basic-resource-type`

export const MEDCLOUD_REMAINING_SUMMARY_CODE = 'medication-remaining-summary'

export const MEDCLOUD_DRUG_GROUP_IDENTIFIER_SYSTEM =
  `${MEDCLOUD_FHIR_BASE}/IdentifierSystem/medcloud-drug-group`

/** MediCloud IMUE0200 special-material (特材) claim record, kept as a Basic. */
export const MEDCLOUD_SPECIAL_MATERIAL_CODE = 'special-material-record'

export const MEDCLOUD_SPECIAL_MATERIAL_EXTENSION_URL =
  `${MEDCLOUD_FHIR_BASE}/StructureDefinition/medcloud-special-material-record`
