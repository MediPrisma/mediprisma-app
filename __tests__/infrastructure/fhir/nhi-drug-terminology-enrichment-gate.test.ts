/**
 * The 12 MB terminology entry loads only for a Bundle it could act on (#682).
 * A chart with no coded medication never gets the enrichment tags, so its
 * every reload asks again; loading the snapshot each time delayed the
 * workspace restore after #675 removed the app's own eligibility check.
 *
 * Each test loads the service after jest.resetModules(), so the mock factory
 * below runs exactly when the service loads '@mediprisma/clinical-data/enrichment'.
 */
import fs from 'node:fs'
import path from 'node:path'
import type * as EnrichmentService from '@/src/infrastructure/fhir/services/nhi-drug-terminology-enrichment.service'

let mockEntryLoads = 0
jest.mock('@mediprisma/clinical-data/enrichment', () => {
  mockEntryLoads += 1
  return jest.requireActual('@mediprisma/clinical-data/enrichment')
})

async function enrichInFreshRegistry(bundle: Record<string, unknown>) {
  const service: typeof EnrichmentService = await import('@/src/infrastructure/fhir/services/nhi-drug-terminology-enrichment.service')
  return service.enrichBundleWithNhiDrugTerminology(bundle)
}

const syntheticBundle = () => JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../e2e/fixtures/synthetic-bundle.json'), 'utf8'),
) as Record<string, unknown>

const request = (resource: Record<string, unknown>) => ({
  resourceType: 'Bundle',
  entry: [{ resource: { resourceType: 'MedicationRequest', authoredOn: '2026-06-01', ...resource } }],
})

beforeEach(() => {
  jest.resetModules()
  mockEntryLoads = 0
})

describe('NHI terminology entry gate', () => {
  it('returns the package result for an uncoded chart without loading the package entry', async () => {
    const bundle = syntheticBundle()
    const gated = await enrichInFreshRegistry(bundle)
    // Fails if the service imports the entry before (or instead of) the pre-check.
    expect(mockEntryLoads).toBe(0)
    expect(gated.bundle).toBe(bundle)

    const actual = jest.requireActual('@mediprisma/clinical-data/enrichment')
    const full = await actual.enrichBundleWithNhiDrugTerminology(syntheticBundle())
    expect(gated.report).toEqual(full.report)
  })

  it('reads a coding that is not an array as no codes, as the package does', async () => {
    const bundle = {
      resourceType: 'Bundle',
      entry: [
        { resource: { resourceType: 'Medication', id: 'm1', code: { coding: { system: 'http://www.whocc.no/atc', code: 'C08CA01' } } } },
        { resource: { resourceType: 'MedicationRequest', medicationCodeableConcept: { coding: { code: 'X' } } } },
      ],
    }
    const gated = await enrichInFreshRegistry(bundle)
    expect(mockEntryLoads).toBe(0)
    expect(gated.bundle).toBe(bundle)
    expect(gated.report.status).toBe('not-applicable')
  })

  it.each([
    ['an NHI drug code', { medicationCodeableConcept: { coding: [{ system: 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw', code: 'BC23456100' }] } }],
    ['a WHO ATC code', { medicationCodeableConcept: { coding: [{ system: 'http://www.whocc.no/atc', code: 'C08CA01' }] } }],
    ['a VGH hospital order', { meta: { source: 'ehr-fhir-bridge/scraper' }, medicationCodeableConcept: { text: 'Amlodipine' } }],
  ])('hands a chart with %s to the package', async (_label, resource) => {
    await enrichInFreshRegistry(request(resource))
    expect(mockEntryLoads).toBe(1)
  })

  it('hands a chart whose referenced Medication carries the code to the package', async () => {
    await enrichInFreshRegistry({
      resourceType: 'Bundle',
      entry: [
        { fullUrl: 'Medication/m1', resource: { resourceType: 'Medication', id: 'm1', code: { coding: [{ system: 'http://www.whocc.no/atc', code: 'C08CA01' }] } } },
        { resource: { resourceType: 'MedicationRequest', medicationReference: { reference: 'Medication/m1' } } },
      ],
    })
    expect(mockEntryLoads).toBe(1)
  })
})
