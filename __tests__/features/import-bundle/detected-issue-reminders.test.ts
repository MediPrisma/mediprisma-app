import { detectedIssueReminders } from '@/features/import-bundle/services/detected-issue-reminders'
import { LocalBundleService } from '@/src/infrastructure/fhir/services/local-bundle.service'
import { recordWithReminders } from './detected-issue-reminders.fixture'

const NOW = Date.parse('2026-12-22T09:00:00+08:00')

describe('AI reminders carried in the Bundle as DetectedIssue (#823)', () => {
  it('reads the assistant\'s DetectedIssues into the card, with severity, grounds and 依據未核對', () => {
    const reminders = detectedIssueReminders(recordWithReminders('sim-p6', '2026-12-22T08:00:00+08:00'), NOW)
    expect(reminders?.patientId).toBe('sim-p6')
    expect(reminders?.items).toEqual([
      { text: 'K 6.1 偏高，仍在用 spironolactone', why: 'K 6.1（12/01），spironolactone 25 mg 使用中', severity: 'high', drugs: [], unchecked: false,
        evidence: [
          { text: 'K 6.1 (12/01)', source: 'Observation/k1', record: { resourceType: 'Observation', resourceId: 'k1', label: 'K 6.1 mmol/L', date: '2026-12-01' } },
          { text: '去年的 K 5.9', source: '' },
        ] },
      { text: 'eGFR 下降中', why: 'eGFR 45 → 38', severity: 'medium', drugs: [], unchecked: true, evidence: [] },
    ])
  })

  it('shows those written before the day of the visit they were prepared for, until that day is over', () => {
    const preparedAhead = (at: string, visit: string) => detectedIssueReminders(recordWithReminders('sim-p6', at, visit), NOW)?.items
    // The evening before, and on Friday for Tuesday.
    expect(preparedAhead('2026-12-21T22:00:00+08:00', '2026-12-22')).toHaveLength(2)
    expect(preparedAhead('2026-12-18T22:00:00+08:00', '2026-12-22')).toHaveLength(2)
    // 依據未核對 is still read beside the visit's day.
    expect(preparedAhead('2026-12-21T22:00:00+08:00', '2026-12-22')?.map((item) => item.unchecked)).toEqual([false, true])
    // Tomorrow's clinic, read ahead of it.
    expect(preparedAhead('2026-12-21T22:00:00+08:00', '2026-12-23')).toHaveLength(2)
    // A visit that is over: only what was written today.
    expect(preparedAhead('2026-12-20T22:00:00+08:00', '2026-12-21')).toBeUndefined()
    expect(preparedAhead('2026-12-22T08:00:00+08:00', '2026-12-21')).toHaveLength(2)
    expect(preparedAhead('2026-12-21T22:00:00+08:00', 'soon')).toBeUndefined()
  })

  it('without a visit day, shows only those written today in Taiwan', () => {
    // 2026-12-21 23:30 in Taiwan is yesterday there, though the same UTC day as the morning after.
    expect(detectedIssueReminders(recordWithReminders('sim-p6', '2026-12-21T23:30:00+08:00'), NOW)).toBeUndefined()
    expect(detectedIssueReminders(recordWithReminders('sim-p6', '2026-12-21T16:30:00Z'), NOW)?.items).toHaveLength(2)
    expect(detectedIssueReminders(recordWithReminders('sim-p6', '2026-12-22'), NOW)?.items).toHaveLength(2)
  })

  it('shows none for another patient, without the tag, or with no DetectedIssue', () => {
    const record = recordWithReminders('sim-p6', '2026-12-22T08:00:00+08:00')
    const otherPatient = { ...record, entry: record.entry.map((entry) => entry.resource.resourceType === 'DetectedIssue'
      ? { ...entry, resource: { ...entry.resource, patient: { reference: 'Patient/someone-else' } } } : entry) }
    expect(detectedIssueReminders(otherPatient, NOW)).toBeUndefined()
    // Another system's DetectedIssue (no ai-reminder tag) is not shown this time.
    const untagged = { ...record, entry: record.entry.map((entry) => ({ ...entry, resource: { ...entry.resource, meta: undefined } })) }
    expect(detectedIssueReminders(untagged, NOW)).toBeUndefined()
    expect(detectedIssueReminders({ ...record, entry: record.entry.slice(0, 2) }, NOW)).toBeUndefined()
  })

  it('shows none withdrawn (cancelled, entered-in-error), and none at all where every one is', () => {
    const record = recordWithReminders('sim-p6', '2026-12-22T08:00:00+08:00')
    const withStatus = (status: (id: string) => string) => ({ ...record, entry: record.entry.map((entry) => entry.resource.resourceType === 'DetectedIssue'
      ? { ...entry, resource: { ...entry.resource, status: status(entry.resource.id) } } : entry) })
    for (const withdrawn of ['cancelled', 'entered-in-error']) {
      expect(detectedIssueReminders(withStatus((id) => (id === 'ai-reminder-1' ? withdrawn : 'preliminary')), NOW)?.items.map((item) => item.severity)).toEqual(['medium'])
      expect(detectedIssueReminders(withStatus(() => withdrawn), NOW)).toBeUndefined()
    }
  })

  it('reads them after 雲端懷爾抓抓 has rewritten their references to full URLs', () => {
    const record = recordWithReminders('sim-p6', '2026-12-22T08:00:00+08:00')
    const toUrl = (reference: string) => ({ 'Patient/sim-p6': 'urn:uuid:Patient-sim-p6', 'Observation/k1': 'urn:uuid:Observation-k1' } as Record<string, string>)[reference] ?? reference
    const merged = JSON.parse(JSON.stringify(record), (key, value) => (key === 'reference' && typeof value === 'string' ? toUrl(value) : value))
    expect(merged.entry[3].resource.patient.reference).toBe('urn:uuid:Patient-sim-p6')
    const reminders = detectedIssueReminders(merged, NOW)
    expect(reminders?.items).toHaveLength(2)
    expect(reminders?.items[0].evidence[0]).toEqual(expect.objectContaining({ source: 'urn:uuid:Observation-k1', record: expect.objectContaining({ resourceId: 'k1', label: 'K 6.1 mmol/L' }) }))
  })

  // Guard: the reminders and the Device that wrote them are the assistant's assertions, not the
  // patient's record. Nothing the clinical lists, CDSS rules or AI context read may carry them.
  // If this fails, a new mapping picked them up: filter `isAiReminderResource` where it reads them.
  it('keeps them out of the clinical data every screen, CDSS rule and AI context reads', () => {
    const parsed = LocalBundleService.parse(recordWithReminders('sim-p6', '2026-12-22T08:00:00+08:00'))
    expect(parsed?.collection.observations).toHaveLength(1)
    expect(parsed?.collection.devices).toEqual([])
    const clinical = JSON.stringify(parsed)
    expect(clinical).not.toMatch(/DetectedIssue|ai-reminder|門診助理 AI|spironolactone/)
  })
})
