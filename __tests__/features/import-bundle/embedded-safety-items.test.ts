/**
 * The AI reminders read from mediprisma:embed-import (#804): optional, kept only for the one patient
 * the record holds, each ground found in the record or kept as given. Synthetic data only.
 */
import { embeddedSafetyItems } from '@/features/import-bundle/services/embedded-safety-items'

const bundle = (patientIds: string[] = ['sim-a']) => JSON.stringify({
  resourceType: 'Bundle', type: 'collection', entry: [
    ...patientIds.map((id) => ({ resource: { resourceType: 'Patient', id } })),
    { fullUrl: 'urn:uuid:obs-k', resource: { resourceType: 'Observation', id: 'obs-k', code: { coding: [{ display: 'Potassium' }] }, valueQuantity: { value: 6.1, unit: 'mmol/L' }, effectiveDateTime: '2026-09-20T08:00:00+08:00' } },
    { resource: { resourceType: 'Observation', id: 'obs-egfr', code: { coding: [{ system: 'http://loinc.org', code: '77147-7' }] }, valueQuantity: { value: 40 } } },
    { resource: { resourceType: 'MedicationRequest', id: 'rx-1', medicationCodeableConcept: { text: 'Spironolactone 25 mg' }, authoredOn: '2026-09-21' } },
  ],
})
const item = (over: Record<string, unknown> = {}) => ({
  text: 'K 6.1 偏高，仍在用 spironolactone', why: 'K 6.1', severity: 'high', drugs: ['spironolactone'],
  evidence: [{ text: 'K 6.1', source: 'Observation/obs-k' }, { text: 'Rx', source: 'MedicationRequest/rx-1' }, { text: '草稿', source: 'MedicationRequest/none' }, { text: 'eGFR 40', source: 'Observation/obs-egfr' }],
  ...over,
})

describe('embeddedSafetyItems', () => {
  it('reads the reminders for the one patient the record holds, each ground found in the record or as given', () => {
    const read = embeddedSafetyItems([item({ unchecked: ['line-missing'] })], bundle(), ['sim-a'])
    expect(read?.patientId).toBe('sim-a')
    expect(read?.items[0]).toMatchObject({ severity: 'high', unchecked: true, drugs: ['spironolactone'] })
    expect(read?.items[0].evidence.map((line) => line.record)).toEqual([
      { resourceType: 'Observation', resourceId: 'obs-k', label: 'Potassium 6.1 mmol/L', date: '2026-09-20' },
      { resourceType: 'MedicationRequest', resourceId: 'rx-1', label: 'Spironolactone 25 mg', date: '2026-09-21' },
      undefined,
      // Found, but named only by a code: the assistant's line, still opening the record's resource.
      { resourceType: 'Observation', resourceId: 'obs-egfr', label: 'eGFR 40' },
    ])
    expect(read?.items[0].evidence[2].text).toBe('草稿')
  })

  it('keeps none when the record loaded is not the one sent, or holds other than one patient', () => {
    expect(embeddedSafetyItems([item()], bundle(), ['sim-b'])).toBeUndefined()
    expect(embeddedSafetyItems([item()], bundle(['sim-a', 'sim-b']), ['sim-a'])).toBeUndefined()
    expect(embeddedSafetyItems([item()], bundle(), [])).toBeUndefined()
  })

  it('imports as before with none when the field is missing or not readable, and leaves out a malformed reminder', () => {
    expect(embeddedSafetyItems(undefined, bundle(), ['sim-a'])).toBeUndefined()
    expect(embeddedSafetyItems('high', bundle(), ['sim-a'])).toBeUndefined()
    expect(embeddedSafetyItems([item({ severity: 'urgent' })], bundle(), ['sim-a'])).toBeUndefined()
    expect(embeddedSafetyItems([item(), item({ text: '' }), item({ drugs: 'x' }), null], bundle(), ['sim-a'])?.items).toHaveLength(1)
    expect(embeddedSafetyItems([item()], 'not json', ['sim-a'])).toBeUndefined()
  })
})
