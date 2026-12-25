import { LocalBundleService } from '@/src/infrastructure/fhir/services/local-bundle.service'

// Synthetic data only. A result with no source encounter link is attributed by
// LocalBundleService; these cases pin which visit it lands on.

const HOSPITAL = { reference: 'Organization/hospital-a', display: '合成測試醫院' }
const CLINIC = { reference: 'Organization/clinic-b', display: '合成測試診所' }

const patient = { resourceType: 'Patient', id: 'p1' }
const organizations = [
  { resourceType: 'Organization', id: 'hospital-a', name: '合成測試醫院' },
  { resourceType: 'Organization', id: 'clinic-b', name: '合成測試診所' },
]

function visit(id: string, code: 'AMB' | 'IMP', start: string, end: string | undefined, serviceProvider?: object) {
  return {
    resourceType: 'Encounter', id, status: 'finished',
    class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code },
    subject: { reference: 'Patient/p1' },
    period: { start, ...(end ? { end } : {}) },
    ...(serviceProvider ? { serviceProvider } : {}),
  }
}

function lab(id: string, day: string, performer?: object, encounter?: string) {
  return {
    resourceType: 'Observation', id, status: 'final',
    category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }],
    code: { text: 'Synthetic analyte ' + id },
    subject: { reference: 'Patient/p1' },
    effectiveDateTime: day + 'T08:00:00+08:00',
    valueQuantity: { value: 1, unit: 'mg/dL' },
    ...(performer ? { performer: [performer] } : {}),
    ...(encounter ? { encounter: { reference: encounter } } : {}),
  }
}

function attribution(resources: object[]): Record<string, string | undefined> {
  const parsed = LocalBundleService.parse({
    resourceType: 'Bundle', type: 'collection',
    entry: [patient, ...organizations, ...resources].map(resource => ({ resource })),
  })!
  return Object.fromEntries(parsed.collection.observations.map((observation: any) =>
    [String(observation.code?.text ?? observation.codeText ?? observation.id).replace('Synthetic analyte ', ''), observation.encounter?.reference]))
}

const clinicVisit = visit('clinic-visit', 'AMB', '2026-01-25', undefined, CLINIC)
const gatewayVisit = visit('gateway-visit', 'AMB', '2026-01-25', undefined, HOSPITAL)
const stay = visit('stay', 'IMP', '2026-01-25', '2026-02-01', HOSPITAL)

it('puts a result taken mid-admission on the admission instead of leaving it on no visit', () => {
  expect(attribution([gatewayVisit, stay, lab('day3', '2026-01-28', HOSPITAL)]))
    .toEqual({ day3: 'Encounter/stay' })
})

it('prefers the same-day visit at the result’s own facility over an earlier-listed visit elsewhere', () => {
  expect(attribution([clinicVisit, stay, lab('admission-day', '2026-01-25', HOSPITAL)]))
    .toEqual({ 'admission-day': 'Encounter/stay' })
})

// Sources do not name a facility the same way on every resource: the visit may
// reference the Organization while the result only carries its name.
it.each([
  ['the result only names the facility', { display: '合成測試醫院' }, HOSPITAL],
  ['the visit only names the facility', HOSPITAL, { display: '合成測試醫院' }],
])('matches the facility by name when %s', (_label, resultFacility, stayFacility) => {
  const namedStay = visit('stay', 'IMP', '2026-01-25', '2026-02-01', stayFacility)
  const otherClinic = visit('clinic-visit', 'AMB', '2026-01-25', undefined, { display: '合成測試診所' })
  expect(attribution([otherClinic, namedStay, lab('admission-day', '2026-01-25', resultFacility)]))
    .toEqual({ 'admission-day': 'Encounter/stay' })
})

it('does not move a result into a stay at another facility', () => {
  expect(attribution([stay, lab('elsewhere', '2026-01-28', CLINIC)]))
    .toEqual({ elsewhere: undefined })
})

it('leaves a mid-stay result unattributed when two stays at that facility overlap', () => {
  const second = visit('second-stay', 'IMP', '2026-01-27', '2026-02-03', HOSPITAL)
  expect(attribution([stay, second, lab('ambiguous', '2026-01-28', HOSPITAL)]))
    .toEqual({ ambiguous: undefined })
})

it('does not use a stay with no discharge date as a containing period', () => {
  const open = visit('open-stay', 'IMP', '2026-01-25', undefined, HOSPITAL)
  expect(attribution([open, lab('later', '2026-01-28', HOSPITAL)]))
    .toEqual({ later: undefined })
})

it('keeps the previous first-visit-of-the-day result when facilities are unknown', () => {
  const first = visit('first', 'AMB', '2026-01-25', undefined)
  const second = visit('second', 'AMB', '2026-01-25', undefined)
  expect(attribution([first, second, lab('same-day', '2026-01-25')]))
    .toEqual({ 'same-day': 'Encounter/first' })
})

it('never overrides an encounter link the source already supplied', () => {
  expect(attribution([gatewayVisit, stay, lab('linked', '2026-01-28', HOSPITAL, 'Encounter/gateway-visit')]))
    .toEqual({ linked: 'Encounter/gateway-visit' })
})
