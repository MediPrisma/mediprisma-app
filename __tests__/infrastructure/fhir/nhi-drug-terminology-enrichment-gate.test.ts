/**
 * The 12 MB terminology entry loads only for a Bundle it could act on (#682).
 * A chart with no coded medication never gets the enrichment tags, so its
 * every reload asks again; loading the snapshot each time delayed the
 * workspace restore after #675 removed the app's own eligibility check.
 */
import fs from 'node:fs'
import path from 'node:path'

const packageEnrich = jest.fn()
jest.mock('@mediprisma/clinical-data/enrichment', () => {
  const actual = jest.requireActual('@mediprisma/clinical-data/enrichment')
  return {
    ...actual,
    enrichBundleWithNhiDrugTerminology: (...args: unknown[]) => {
      packageEnrich(...args)
      return actual.enrichBundleWithNhiDrugTerminology(...args)
    },
  }
})

import { enrichBundleWithNhiDrugTerminology } from '@/src/infrastructure/fhir/services/nhi-drug-terminology-enrichment.service'

const syntheticBundle = () => JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../e2e/fixtures/synthetic-bundle.json'), 'utf8'),
) as Record<string, unknown>

const request = (resource: Record<string, unknown>) => ({
  resourceType: 'Bundle',
  entry: [{ resource: { resourceType: 'MedicationRequest', authoredOn: '2026-06-01', ...resource } }],
})

beforeEach(() => packageEnrich.mockClear())

describe('NHI terminology entry gate', () => {
  it('returns the package result for an uncoded chart without loading the package entry', async () => {
    const bundle = syntheticBundle()
    const gated = await enrichBundleWithNhiDrugTerminology(bundle)
    expect(packageEnrich).not.toHaveBeenCalled()
    expect(gated.bundle).toBe(bundle)

    const actual = jest.requireActual('@mediprisma/clinical-data/enrichment')
    const full = await actual.enrichBundleWithNhiDrugTerminology(syntheticBundle())
    expect(gated.report).toEqual(full.report)
  })

  it.each([
    ['an NHI drug code', { medicationCodeableConcept: { coding: [{ system: 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw', code: 'BC23456100' }] } }],
    ['a WHO ATC code', { medicationCodeableConcept: { coding: [{ system: 'http://www.whocc.no/atc', code: 'C08CA01' }] } }],
    ['a VGH hospital order', { meta: { source: 'ehr-fhir-bridge/scraper' }, medicationCodeableConcept: { text: 'Amlodipine' } }],
  ])('hands a chart with %s to the package', async (_label, resource) => {
    await enrichBundleWithNhiDrugTerminology(request(resource))
    expect(packageEnrich).toHaveBeenCalledTimes(1)
  })

  it('hands a chart whose referenced Medication carries the code to the package', async () => {
    await enrichBundleWithNhiDrugTerminology({
      resourceType: 'Bundle',
      entry: [
        { fullUrl: 'Medication/m1', resource: { resourceType: 'Medication', id: 'm1', code: { coding: [{ system: 'http://www.whocc.no/atc', code: 'C08CA01' }] } } },
        { resource: { resourceType: 'MedicationRequest', medicationReference: { reference: 'Medication/m1' } } },
      ],
    })
    expect(packageEnrich).toHaveBeenCalledTimes(1)
  })
})
