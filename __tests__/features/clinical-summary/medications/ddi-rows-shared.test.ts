import { renderHook } from '@testing-library/react'
import { interactionCheckBody, planInteractionCheck } from '@mediprisma/vghtpe-ddi-check'
import { medicationCheckRowsFromBundle, partitionMedicationRecords } from '@mediprisma/clinical-data'
import { enrichBundleWithNhiDrugTerminology as enrichInPackage } from '@mediprisma/clinical-data/enrichment'
import { enrichBundleWithNhiDrugTerminology } from '@/src/infrastructure/fhir/services/nhi-drug-terminology-enrichment.service'
import { LocalBundleService } from '@/src/infrastructure/fhir/services/local-bundle.service'
import { useMedicationRows } from '@/features/clinical-summary/medications/hooks/useMedicationRows'
import { interactionCheckRows } from '@/features/clinical-summary/medications/hooks/useInteractionCheck'
import interaction from '@/e2e/fixtures/interaction-bundle.json'
import hospitalMedications from '@/e2e/fixtures/hospital-medications-bundle.json'
import crossSource from '@/e2e/fixtures/cross-source-prescriptions.json'
import crossSourceCopies from '@/e2e/fixtures/cross-source-prescription-copies.json'
import topical from '@/e2e/fixtures/topical-source-comparison.json'
import traceton from '@/e2e/fixtures/fake-traceton-patient-bundle.json'
import hospitalCdss from '@/e2e/fixtures/hospital-cdss-bundle.json'

// The outpatient assistant prescans a patient's medicines with @mediprisma/clinical-data's
// medicationCheckRowsFromBundle (mediprisma-ai-assistant#435). It must send the hospital
// interaction service the very request 醫析's 安全 tab sends for the same Bundle: the medication
// fixtures go through 醫析's whole pipeline (enrichment, LocalBundleService.parse, useMedicationRows)
// and through the package, and the two requests and the rows they are read from must match.
const NOW = Date.parse('2026-11-13T04:00:00Z')
jest.mock('@/src/shared/hooks/use-now.hook', () => ({ useNow: () => NOW }))

// Unless a check states otherwise, compare everything the check reads from a row.
const CHECK_FIELDS = ['title', 'secondaryTitle', 'status', 'isInactive', 'encounterReference', 'drugKey', 'route',
  'nhiDrugCode', 'hospitalNhiCodes', 'durationDays', 'startedOnIso', 'dispensedOnIso', 'endDateIso', 'isChronic',
  'chronicFills', 'drugTerminology', 'hospitalMedicationName'] as const
const checkFields = (row: Record<string, unknown>) =>
  Object.fromEntries(CHECK_FIELDS.flatMap(field => row[field] === undefined ? [] : [[field, row[field]]]))

const FIXTURES: Record<string, unknown> = {
  'interaction-bundle': interaction,
  'hospital-medications-bundle': hospitalMedications,
  'cross-source-prescriptions': crossSource,
  'cross-source-prescription-copies': crossSourceCopies,
  'topical-source-comparison': topical,
  'fake-traceton-patient-bundle': traceton,
  'hospital-cdss-bundle': hospitalCdss,
}

describe.each(Object.entries(FIXTURES))('%s', (_name, fixture) => {
  it('sends the same interaction request from 醫析 and from @mediprisma/clinical-data', async () => {
    const source = JSON.parse(JSON.stringify(fixture)) as Record<string, unknown>
    const { bundle: inApp } = await enrichBundleWithNhiDrugTerminology(JSON.parse(JSON.stringify(source)), { recordedAt: '2026-11-13T04:00:00Z' })
    const medications = LocalBundleService.parse(inApp)!.collection.medications
    const { result } = renderHook(() => useMedicationRows(partitionMedicationRecords(medications).prescriptions, 'medical', 'zh-TW'))
    const appRows = interactionCheckRows(result.current)

    const { bundle: inPackage } = await enrichInPackage(JSON.parse(JSON.stringify(source)), { recordedAt: '2026-11-13T04:00:00Z' })
    const packageRows = medicationCheckRowsFromBundle(inPackage, { nowMs: NOW, audience: 'medical', locale: 'zh-TW' })

    expect(packageRows.map(row => checkFields(row as unknown as Record<string, unknown>))).toEqual(appRows.map(row => checkFields(row as unknown as Record<string, unknown>)))
    expect(interactionCheckBody(planInteractionCheck(packageRows, NOW))).toEqual(interactionCheckBody(planInteractionCheck(appRows, NOW)))
  })
})
