// The AI reminders as mediprisma-ai-assistant#914 adds them to a Bundle (its posted example, synthetic).
const TAG = { system: 'https://mediprisma.tw/fhir/CodeSystem/resource-origin', code: 'ai-reminder' }
const AIAST = { system: 'http://terminology.hl7.org/CodeSystem/v3-ObservationValue', code: 'AIAST', display: 'Artificial Intelligence asserted' }

export function aiReminderEntries(patientId: string, identifiedDateTime: string) {
  return [
    { fullUrl: 'urn:uuid:Device-mediprisma-ai-assistant', resource: { resourceType: 'Device', id: 'mediprisma-ai-assistant', meta: { tag: [TAG], security: [AIAST] },
      deviceName: [{ name: '門診助理 AI', type: 'user-friendly-name' }], version: [{ value: 'gpt-test' }] } },
    { fullUrl: 'urn:uuid:DetectedIssue-ai-reminder-1', resource: { resourceType: 'DetectedIssue', id: 'ai-reminder-1', meta: { tag: [TAG], security: [AIAST] },
      status: 'preliminary', code: { text: 'K 6.1 偏高，仍在用 spironolactone' }, severity: 'high', patient: { reference: `Patient/${patientId}` },
      identifiedDateTime, author: { reference: 'Device/mediprisma-ai-assistant' }, detail: 'K 6.1（12/01），spironolactone 25 mg 使用中',
      evidence: [{ detail: [{ reference: 'Observation/k1', display: 'K 6.1 (12/01)' }] }, { detail: [{ display: '去年的 K 5.9' }] }] } },
    { fullUrl: 'urn:uuid:DetectedIssue-ai-reminder-2', resource: { resourceType: 'DetectedIssue', id: 'ai-reminder-2', meta: { tag: [TAG], security: [AIAST] },
      extension: [{ url: 'https://mediprisma.tw/fhir/StructureDefinition/ai-reminder-unchecked', valueCode: 'no-evidence' }],
      status: 'preliminary', code: { text: 'eGFR 下降中' }, severity: 'moderate', patient: { reference: `Patient/${patientId}` },
      identifiedDateTime, author: { reference: 'Device/mediprisma-ai-assistant' }, detail: 'eGFR 45 → 38' } },
  ]
}

export function recordWithReminders(patientId: string, identifiedDateTime: string) {
  return { resourceType: 'Bundle', type: 'collection', entry: [
    { fullUrl: `urn:uuid:Patient-${patientId}`, resource: { resourceType: 'Patient', id: patientId } },
    { fullUrl: 'urn:uuid:Observation-k1', resource: { resourceType: 'Observation', id: 'k1', status: 'final', subject: { reference: `Patient/${patientId}` },
      code: { text: 'K' }, valueQuantity: { value: 6.1, unit: 'mmol/L' }, effectiveDateTime: '2026-12-01' } },
    ...aiReminderEntries(patientId, identifiedDateTime),
  ] }
}
