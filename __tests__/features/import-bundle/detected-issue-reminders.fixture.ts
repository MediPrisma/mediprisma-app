// The AI reminders as mediprisma-ai-assistant#914 adds them to a Bundle (its posted example after #919,
// synthetic): no fullUrl of their own, every reference a `Type/id` in the same Bundle.
const TAG = { system: 'https://mediprisma.tw/fhir/CodeSystem/resource-origin', code: 'ai-reminder' }
const AIAST = { system: 'http://terminology.hl7.org/CodeSystem/v3-ObservationValue', code: 'AIAST', display: 'Artificial Intelligence asserted' }

export function aiReminderEntries(patientId: string, identifiedDateTime: string, visitDate?: string) {
  const visit = visitDate ? [{ url: 'https://mediprisma.tw/fhir/StructureDefinition/ai-reminder-visit-date', valueDate: visitDate }] : []
  return [
    { resource: { resourceType: 'Device', id: 'mediprisma-ai-assistant', meta: { tag: [TAG], security: [AIAST] },
      deviceName: [{ name: '門診助理 AI', type: 'user-friendly-name' }], version: [{ value: 'gpt-test' }] } },
    { resource: { resourceType: 'DetectedIssue', id: 'ai-reminder-1', meta: { tag: [TAG], security: [AIAST] }, ...(visit.length ? { extension: visit } : {}),
      status: 'preliminary', code: { text: 'K 6.1 偏高，仍在用 spironolactone' }, severity: 'high', patient: { reference: `Patient/${patientId}` },
      identifiedDateTime, author: { reference: 'Device/mediprisma-ai-assistant' }, detail: 'K 6.1（12/01），spironolactone 25 mg 使用中',
      evidence: [{ detail: [{ reference: 'Observation/k1', display: 'K 6.1 (12/01)' }] }, { detail: [{ display: '去年的 K 5.9' }] }] } },
    { resource: { resourceType: 'DetectedIssue', id: 'ai-reminder-2', meta: { tag: [TAG], security: [AIAST] },
      extension: [...visit, { url: 'https://mediprisma.tw/fhir/StructureDefinition/ai-reminder-unchecked', valueCode: 'no-evidence' }],
      status: 'preliminary', code: { text: 'eGFR 下降中' }, severity: 'moderate', patient: { reference: `Patient/${patientId}` },
      identifiedDateTime, author: { reference: 'Device/mediprisma-ai-assistant' }, detail: 'eGFR 45 → 38' } },
  ]
}

export function recordWithReminders(patientId: string, identifiedDateTime: string, visitDate?: string) {
  return { resourceType: 'Bundle', type: 'collection', entry: [
    { fullUrl: `urn:uuid:Patient-${patientId}`, resource: { resourceType: 'Patient', id: patientId } },
    { fullUrl: 'urn:uuid:Observation-k1', resource: { resourceType: 'Observation', id: 'k1', status: 'final', subject: { reference: `Patient/${patientId}` },
      code: { text: 'K' }, valueQuantity: { value: 6.1, unit: 'mmol/L' }, effectiveDateTime: '2026-12-01' } },
    ...aiReminderEntries(patientId, identifiedDateTime, visitDate),
  ] }
}
