// Verified errors in the official NHI drug dictionary, applied when a medication's terminology is read.
// Moved to @mediprisma/clinical-data (src/medication/nhi-dictionary-errata.ts, with the errata file and
// docs/NHI-DRUG-DICTIONARY-ERRATA.md), shared with the outpatient assistant (mediprisma-ai-assistant#435).
export { applyNhiDictionaryErrata } from '@mediprisma/clinical-data'
