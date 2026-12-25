/**
 * The home 722 reaches decision support: asked from the service's CDSS
 * endpoint, handed to the profile builder, and read back as HTN DP-03's home
 * blood pressure with its window and amount, a short week noted rather than
 * dropped (owner, 2026-11-30). A pair the physician types still wins.
 * Every value is invented.
 */
import { createFhirCdssPatientProfile } from '@voho0000/personalized-care-fhir'
import { fetchCdssHomeBp722, withHome722Notice } from '@/features/clinical-decision-support/utils/home-bp-722'
import { applyClinicVitals } from '@/features/clinical-decision-support/utils/apply-clinic-vitals'

const homeBp = {
  start: '2026-11-20', end: '2026-11-26', systolic: 133.4, diastolic: 82.2, heartRate: 69, days: 7,
  morningSessions: 7, bedtimeSessions: 7, sufficient: true,
  spread: { systolic: [130, 136], diastolic: [80, 84], heartRate: [68, 70], readings: 14 },
  notice: { ageDays: 4, text: '居家 722：11/20–11/26（距今 4 天），7 天、14 個時段、14 筆' },
}

function answering(status: number, body: unknown) {
  return jest.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response)
}

describe('asking the home-measurement service for the 722', () => {
  it('posts the query with the doctor\'s sign-in to the CDSS endpoint, and keeps the 722 as given', async () => {
    const fetchImpl = answering(200, { chart: '1000001', homeBp, dataComplete: true })
    const home = await fetchCdssHomeBp722({ chart: '1000001' }, async () => 'token', fetchImpl)
    expect(fetchImpl).toHaveBeenCalledWith('https://health-app.mediprisma.tw/api/cdss/home-bp', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ authorization: 'Bearer token' }),
      body: JSON.stringify({ chart: '1000001' }),
    }))
    expect(home?.notice.text).toBe(homeBp.notice.text)
    expect(home?.systolic).toBe(133.4)
  })

  it('keeps a short or incomplete week, and says so in its notice', async () => {
    const short = await fetchCdssHomeBp722({ chart: '1' }, async () => 't', answering(200, { homeBp: { ...homeBp, sufficient: false }, dataComplete: true }))
    expect(short?.notice.text).toBe(`${homeBp.notice.text}，資料不足`)
    const both = await fetchCdssHomeBp722({ chart: '1' }, async () => 't', answering(200, { homeBp: { ...homeBp, sufficient: false }, dataComplete: false }))
    expect(both?.notice.text).toBe(`${homeBp.notice.text}，資料不足，資料可能不完整`)
  })

  it('gives no 722 when there is none, when refused, signed out or unreachable', async () => {
    expect(await fetchCdssHomeBp722({ chart: '1' }, async () => 't', answering(200, { homeBp: null, olderThan3Months: true }))).toBeNull()
    expect(await fetchCdssHomeBp722({ chart: '1' }, async () => 't', answering(403, {}))).toBeNull()
    const never = jest.fn()
    expect(await fetchCdssHomeBp722({ chart: '1' }, async () => null, never)).toBeNull()
    expect(never).not.toHaveBeenCalled()
    expect(await fetchCdssHomeBp722({ chart: '1' }, async () => 't', jest.fn(async () => { throw new Error('offline') }))).toBeNull()
  })
})

describe('the 722 on the profile and on DP-03', () => {
  const patient = { id: 'p-722', resourceType: 'Patient', gender: 'male', birthDate: '1960-01-01' }
  const now = new Date('2026-11-30T09:00:00+08:00')
  const build = () => createFhirCdssPatientProfile({ patient, conditions: [], encounters: [], observations: [], medications: [], allergies: [], carePlans: [], procedures: [], immunizations: [], diagnosticReports: [], documentReferences: [], homeBp722: homeBp, now } as never)

  it('fills the home blood pressure the HTN pack reads, and the treatment blood pressure', () => {
    const profile = build()
    expect(profile.facts.homeBloodPressure?.zh).toBe('133/82 mmHg（居家 722）')
    expect(profile.facts.homeBloodPressure?.home722?.notice).toBe(homeBp.notice.text)
    expect(profile.facts.bloodPressure?.zh).toBe('133/82 mmHg（居家 722）')
  })

  it('a home pair the physician types wins over the 722', () => {
    const profile = build()
    const typed = applyClinicVitals(profile, {
      entries: {
        homeSystolic: { value: 146, measuredOn: '2026-11-30', modifiedAt: '2026-11-30T01:00:00.000Z' },
        homeDiastolic: { value: 92, measuredOn: '2026-11-30', modifiedAt: '2026-11-30T01:00:00.000Z' },
      },
    } as never)
    expect(typed.facts.homeBloodPressure?.zh).toMatch(/^146\/92 mmHg（居家，2026-11-30/)
    expect(typed.facts.homeBloodPressure?.home722).toBeUndefined()
  })

  it('a pair from before the 722\'s week (carried from the last visit) does not hide it', () => {
    const profile = build()
    const carried = applyClinicVitals(profile, {
      entries: {
        homeSystolic: { value: 150, measuredOn: '2026-10-29', modifiedAt: '2026-10-29T01:00:00.000Z' },
        homeDiastolic: { value: 95, measuredOn: '2026-10-29', modifiedAt: '2026-10-29T01:00:00.000Z' },
      },
    } as never)
    expect(carried.facts.homeBloodPressure?.zh).toBe('133/82 mmHg（居家 722）')
  })

  it('a clinic reading typed in the room is the office one; the 722 stays the treatment reading', () => {
    const typed = applyClinicVitals(build(), {
      entries: {
        systolic: { value: 128, measuredOn: '2026-11-20', modifiedAt: '2026-11-20T01:00:00.000Z' },
        diastolic: { value: 78, measuredOn: '2026-11-20', modifiedAt: '2026-11-20T01:00:00.000Z' },
        heartRate: { value: 80, measuredOn: '2026-11-20', modifiedAt: '2026-11-20T01:00:00.000Z' },
      },
    } as never)
    expect(typed.facts.bloodPressure?.zh).toBe('133/82 mmHg（居家 722）')
    expect(typed.facts.heartRate?.zh).toBe('69 bpm（居家 722）')
    expect(typed.facts.homeBloodPressure?.zh).toBe('133/82 mmHg（居家 722）')
    expect(typed.facts.officeBloodPressure?.zh).toMatch(/^128\/78 mmHg/)
    expect(typed.facts.officeHeartRate?.numericValue).toBe(80)
  })

  it('without a 722, a clinic reading typed in the room is the treatment reading as before', () => {
    const profile = createFhirCdssPatientProfile({ patient, conditions: [], encounters: [], observations: [], medications: [], allergies: [], carePlans: [], procedures: [], immunizations: [], diagnosticReports: [], documentReferences: [], now } as never)
    const typed = applyClinicVitals(profile, {
      entries: {
        systolic: { value: 128, measuredOn: '2026-11-30', modifiedAt: '2026-11-30T01:00:00.000Z' },
        diastolic: { value: 78, measuredOn: '2026-11-30', modifiedAt: '2026-11-30T01:00:00.000Z' },
      },
    } as never)
    expect(typed.facts.bloodPressure?.zh).toMatch(/^128\/78 mmHg/)
    expect(typed.facts.officeBloodPressure).toBeUndefined()
  })

  it('DP-03 names the 722\'s week and amount; a typed pair keeps its own basis', () => {
    const facts = { homeBloodPressure: { home722: { notice: `${homeBp.notice.text}，資料不足` } } }
    const ask = (basis: string) => ({ id: 'home-bp', label: '居家血壓', answer: { systolic: 133, diastolic: 82, basis } })
    const model = { keyValues: [], measureAsks: [ask('居家 722')] }
    expect(withHome722Notice(model, facts).measureAsks[0].answer.basis).toBe(`${homeBp.notice.text}，資料不足`)
    const typed = { keyValues: [], measureAsks: [ask('居家，2026-11-30 門診輸入')] }
    expect(withHome722Notice(typed, facts).measureAsks[0].answer.basis).toBe('居家，2026-11-30 門診輸入')
    expect(withHome722Notice(model, {})).toBe(model)
  })
})
