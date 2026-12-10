import { createHash, webcrypto } from 'node:crypto'
import { cdssPatientIdentity } from '@/features/clinical-decision-support/telemetry/patient-identity'

// Synthetic IDs only. New-format resident IDs (統一證號) share the national-ID
// shape with second digit 8/9 and are lifelong, so they key a patient as
// stably as a national ID. Old-format resident IDs (second char a letter)
// change on renewal and stay unsupported.
const SOURCE = 'https://cloud-wildcatch.invalid/fhir/IdentifierSystem/source-medcloud-patient-id'
const MASKED_TW = 'https://cloud-wildcatch.invalid/fhir/IdentifierSystem/masked-tw-national-id'
const TVGH = 'urn:oid:tw.gov.id-number'
const base = { id: 'synthetic', resourceType: 'Patient' as const, name: [{ text: '測試病人' }], birthDate: '1970-01-01' }
const withId = (system: string, value: string) => ({ ...base, identifier: [{ system, value }] })
const key = (system: string, value: string) => createHash('sha256')
  .update(JSON.stringify([1, 'vghtpe', '測試病人', '1970-01-01', system, value])).digest('hex')

beforeEach(() => {
  Object.defineProperty(globalThis.crypto, 'subtle', { configurable: true, value: webcrypto.subtle })
})

test.each(['F800000001', 'F900000002'])('TVGH bridge new-format resident ID %s is masked and keyed like a national ID', async (id) => {
  const identity = await cdssPatientIdentity(withId(TVGH, id))
  const masked = `${id.slice(0, 4)}XXX${id.slice(7)}`
  expect(identity.patient_identity).toMatchObject({ identifier_masked: masked, identifier_system: 'urn:mediprisma:vghtpe-bridge:national-id' })
  expect(identity.patient_key_sha256).toBe(key('urn:mediprisma:vghtpe-bridge:national-id', masked))
  expect(JSON.stringify(identity)).not.toContain(id)
})

test('cloud export with an unmasked new-format resident ID masks it before hashing', async () => {
  const identity = await cdssPatientIdentity(withId(SOURCE, 'F800000001'))
  expect(identity.patient_identity).toMatchObject({ identifier_masked: 'F800***001', identifier_system: MASKED_TW })
  expect(identity.patient_key_sha256).toBe(key(MASKED_TW, 'F800***001'))
})

test('cloud export with a header-masked new-format resident ID is accepted', async () => {
  const identity = await cdssPatientIdentity(withId(SOURCE, 'F800***001'))
  expect(identity.patient_key_sha256).toBe(key(MASKED_TW, 'F800***001'))
})

test('national ID keys are unchanged by resident-ID support', async () => {
  expect((await cdssPatientIdentity(withId(TVGH, 'A123456789'))).patient_key_sha256)
    .toBe(key('urn:mediprisma:vghtpe-bridge:national-id', 'A123XXX789'))
  expect((await cdssPatientIdentity(withId(SOURCE, 'A123456789'))).patient_key_sha256).toBe(key(MASKED_TW, 'A123***789'))
})

test.each([
  [TVGH, 'FA00000001'], [SOURCE, 'FA00000001'], [TVGH, 'F300000001'], [SOURCE, 'F300***001'],
])('old-format resident IDs and other second digits stay unsupported (%s %s)', async (system, value) => {
  await expect(cdssPatientIdentity(withId(system, value))).rejects.toThrow('cdss_identity_unavailable')
})
