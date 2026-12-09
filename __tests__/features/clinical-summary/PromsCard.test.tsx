import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PromsCard } from '@/features/clinical-summary/proms/PromsCard'
import { promsAnswerRows, promsChartNumber, promsScales } from '@/features/clinical-summary/proms/proms-api'

// Synthetic patients, questionnaire and answers only.
let mockPatient: any
let mockUser: any
let mockAnonymous = false
let mockSite = true

jest.mock('@/src/application/providers/auth.provider', () => ({
  useAuth: () => ({ user: mockUser, isAnonymous: mockAnonymous }),
}))
jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({
  usePatient: () => ({ patient: mockPatient, loading: false, error: null }),
}))
jest.mock('@/src/application/providers/language.provider', () => ({
  useLanguage: () => ({ locale: 'zh-TW', t: {} }),
}))
jest.mock('@/src/application/telemetry/collector', () => ({ isCollectorSite: () => mockSite }))
jest.mock('@/features/clinical-decision-support/telemetry/fhir-auth', () => ({
  captureFhirRequestAuth: async (uid: string) => ({ uid, isCurrent: () => true, getToken: async () => 'synthetic-token' }),
}))

const MRN = '1000001'
const patient = { id: 'p1', resourceType: 'Patient', identifier: [{ system: 'urn:oid:his.patient.mrn', value: MRN }] }
const URL_DEMO = 'https://example.org/Questionnaire/syn-demo'
const choice = (code: string, display: string) => ({ valueCoding: { system: 'https://example.org/CodeSystem/f', code, display } })
const questionnaire = {
  resourceType: 'Questionnaire', url: URL_DEMO, version: '1.0.0', title: '合成示範量表', status: 'active',
  item: [
    { linkId: 'intro', type: 'display', text: '說明文字' },
    { linkId: 'activity', type: 'group', text: '日常活動', item: [
      { linkId: 'q1', type: 'choice', text: '我能輕鬆做完家事' },
      { linkId: 'q2', type: 'choice', text: '我能出門散步十分鐘' },
    ] },
    { linkId: 'q7', type: 'integer', text: '過去一週有幾天出門活動' },
  ],
}
const record = (id: string, authored: string, score: object, items: object[] = []) => ({
  submissionId: id, responseId: `r-${id}`, receivedAt: authored, authored,
  questionnaire: { url: URL_DEMO, version: '1.0.0' }, score,
  questionnaireResponse: { resourceType: 'QuestionnaireResponse', questionnaire: `${URL_DEMO}|1.0.0`, status: 'completed', authored,
    subject: { identifier: { system: 'https://mediprisma.tw/fhir/pilot/hospital-mrn/vghtpe', value: MRN } }, item: items },
})
const latest = record('00000000-0000-4000-8000-000000000003', '2026-12-10T09:00:00+08:00',
  { status: 'scored', rule_version: '1.0.0', total: 12, subscales: { physical: 5 } },
  [{ linkId: 'activity', item: [{ linkId: 'q1', text: '我能輕鬆做完家事', answer: [choice('often', '經常')] }] },
    { linkId: 'q7', text: '過去一週有幾天出門活動', answer: [{ valueInteger: 0 }] }])
const notScored = record('00000000-0000-4000-8000-000000000002', '2026-11-10T09:00:00+08:00',
  { status: 'not-scored', rule_version: '1.0.0', reason: '缺答過多' })
const older = record('00000000-0000-4000-8000-000000000001', '2026-10-05T09:00:00+08:00',
  { status: 'scored', rule_version: '1.0.0', total: 14 })

let listBody: unknown
let listStatus = 200
const requests: { path: string; body: any }[] = []
beforeEach(() => {
  mockPatient = patient
  mockUser = { uid: 'physician-uid' }
  mockAnonymous = false
  mockSite = true
  listStatus = 200
  listBody = { records: [latest, notScored, older], nextBefore: null }
  requests.length = 0
  global.fetch = jest.fn(async (url: string, init: any) => {
    const path = new URL(url).pathname
    const body = JSON.parse(init.body)
    requests.push({ path, body })
    if (path === '/proms/v1/responses/list') return { status: listStatus, text: async () => JSON.stringify(listBody) }
    if (path === '/proms/v1/questionnaires/read') return { status: 200, text: async () => JSON.stringify(questionnaire) }
    return { status: 404, text: async () => '{}' }
  }) as any
})

describe('PromsCard', () => {
  it('shows the stored score, the date filled in and the trend, asking by the hospital 病歷號', async () => {
    render(<PromsCard />)
    expect(await screen.findByText('合成示範量表')).toBeTruthy()
    expect(requests[0]).toEqual({ path: '/proms/v1/responses/list', body: { site: 'vghtpe', mrn: MRN, page_size: 50 } })
    expect(screen.getByText('2026-12-10')).toBeTruthy()
    const section = document.querySelector('[data-proms-instrument]')!
    expect(section.textContent).toContain('總分 12')
    expect(section.textContent).toContain('physical 5')
    // Oldest to newest; the unscored one says so instead of a number.
    expect(document.querySelector('[data-proms-trend-scale="total"]')!.textContent).toBe('總分：10/05 14 → 11/10 不計分 → 12/10 12')
    // A scale with a single stored value has no trend row.
    expect(document.querySelector('[data-proms-trend-scale="physical"]')).toBeNull()
  })

  it('shows "not scored" with its reason, never 0, when the latest one could not be scored', async () => {
    listBody = { records: [notScored], nextBefore: null }
    render(<PromsCard />)
    expect(await screen.findByText(/不計分/)).toBeTruthy()
    expect(screen.getByText('（缺答過多）')).toBeTruthy()
    expect(screen.queryByText('0')).toBeNull()
    expect(document.querySelector('[data-proms-trend]')).toBeNull()
  })

  it('lists every question in order with the answer, marking skipped ones, once opened', async () => {
    render(<PromsCard />)
    fireEvent.click(await screen.findByText('逐題答案'))
    const details = document.querySelector('details')!
    details.open = true
    fireEvent(details, new Event('toggle'))
    expect(await screen.findByText('我能出門散步十分鐘')).toBeTruthy()
    expect(screen.getByText('經常')).toBeTruthy()
    expect(screen.getByText('未答')).toBeTruthy()
    // 0 days is a real answer, shown as 0.
    expect(screen.getByText('0')).toBeTruthy()
    expect(screen.queryByText('說明文字')).toBeNull()
  })

  it.each([
    ['no results', () => { listBody = { records: [], nextBefore: null } }],
    ['the service refuses (no permission or unreachable)', () => { listStatus = 403 }],
    ['an anonymous account', () => { mockAnonymous = true }],
    ['a patient without a 病歷號', () => { mockPatient = { ...patient, identifier: [] } }],
    ['another site', () => { mockSite = false }],
  ])('shows nothing for %s', async (_label, arrange) => {
    arrange()
    const { container } = render(<PromsCard />)
    await waitFor(() => expect(requests.length).toBeLessThanOrEqual(2))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(container.innerHTML).toBe('')
  })
})

describe('proms-api', () => {
  it('uses one unambiguous 病歷號 only', () => {
    expect(promsChartNumber(patient as any)).toBe(MRN)
    expect(promsChartNumber({ ...patient, identifier: [...patient.identifier, { system: 'urn:oid:his.patient.mrn', value: '1000002' }] } as any)).toBeNull()
  })

  it('without the questionnaire, still shows the answered questions', () => {
    expect(promsAnswerRows(latest as any, null).map(row => row.text)).toEqual(['我能輕鬆做完家事', '過去一週有幾天出門活動'])
  })

  it('reads the stored score as scales; not scored stays not scored', () => {
    expect(promsScales(latest.score)).toEqual([{ id: 'total', status: 'scored', value: 12 }, { id: 'physical', status: 'scored', value: 5 }])
    expect(promsScales(notScored.score)).toEqual([{ id: 'total', status: 'notScored', reason: '缺答過多' }])
    expect(promsScales({ status: 'something-else' })).toBeNull()
  })

  it('leaves out a response whose score shape it cannot read', async () => {
    listBody = { records: [{ ...latest, score: { status: 'unknown-shape' } }, older], nextBefore: null }
    render(<PromsCard />)
    expect(await screen.findByText('2026-10-05')).toBeTruthy()
    expect(screen.queryByText('2026-12-10')).toBeNull()
  })
})
