import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PromsCard, promsDay, promsRowDay } from '@/features/clinical-summary/proms/PromsCard'
import { listPromsResponses, promsAnswerRows, promsChartNumber, promsItemScores, promsSameAnswer, promsScales } from '@/features/clinical-summary/proms/proms-api'

// Synthetic patients, questionnaire and answers only.
let mockPatient: any
let mockUser: any
let mockAnonymous = false
let mockSite = true
let mockOwnDoctorId: string | null = null
let mockDoctorChanging = false

jest.mock('@/src/application/providers/auth.provider', () => ({
  useAuth: () => ({ user: mockUser, isAnonymous: mockAnonymous }),
}))
jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({
  usePatient: () => ({ patient: mockPatient, loading: false, error: null }),
}))
jest.mock('@/src/application/hooks/use-hospital-capture-reasons.hook', () => ({
  useOwnDoctorId: () => mockOwnDoctorId,
  useOwnDoctorChanging: () => mockDoctorChanging,
}))
jest.mock('@/src/application/providers/language.provider', () => ({
  useLanguage: () => ({ locale: 'zh-TW', t: {} }),
}))
jest.mock('@/src/application/telemetry/collector', () => ({ isCollectorSite: () => mockSite }))
const mockAuth: { currentUser: any } = { currentUser: null }
jest.mock('@/src/shared/config/firebase.config', () => ({ auth: mockAuth }))
process.env.NEXT_PUBLIC_CDSS_ADMISSION = 'firebase'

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
const record = (id: string, authored: string, scales: object[], items: object[] = []) => ({
  submissionId: id, responseId: `r-${id}`, receivedAt: authored, authored,
  questionnaire: { url: URL_DEMO, version: '1.0.0' }, schemaVersion: 2,
  score: { ruleSet: { id: 'syn-demo-scoring', version: '1.0.0', digest: 'a'.repeat(64) }, questionnaire: `${URL_DEMO}|1.0.0`, scales },
  questionnaireResponse: { resourceType: 'QuestionnaireResponse', questionnaire: `${URL_DEMO}|1.0.0`, status: 'completed', authored,
    subject: { identifier: { system: 'https://mediprisma.tw/fhir/pilot/hospital-mrn/vghtpe', value: MRN } }, item: items },
})
const latest = record('00000000-0000-4000-8000-000000000003', '2026-12-10T09:00:00+08:00',
  [{ scaleId: 'total', status: 'scored', score: 12, raw: 12, answered: 3, total: 3 }, { scaleId: 'physical', status: 'scored', score: 5, raw: 5, answered: 1, total: 2 }],
  [{ linkId: 'activity', item: [{ linkId: 'q1', text: '我能輕鬆做完家事', answer: [choice('often', '經常')] }] },
    { linkId: 'q7', text: '過去一週有幾天出門活動', answer: [{ valueInteger: 0 }] }])
const notScored = record('00000000-0000-4000-8000-000000000002', '2026-11-10T09:00:00+08:00',
  [{ scaleId: 'total', status: 'notScored', reason: 'tooFewAnswers', answered: 1, total: 3, minAnswered: 2 }])
const older = record('00000000-0000-4000-8000-000000000001', '2026-10-05T09:00:00+08:00',
  [{ scaleId: 'total', status: 'scored', score: 14, raw: 14, answered: 3, total: 3 }])

let listBody: unknown
let listStatus = 200
const requests: { path: string; body: any }[] = []
beforeEach(() => {
  mockPatient = patient
  mockUser = { uid: 'physician-uid' }
  mockAuth.currentUser = { uid: 'physician-uid', isAnonymous: false, getIdToken: async () => 'synthetic-token' }
  mockAnonymous = false
  mockSite = true
  mockOwnDoctorId = null
  mockDoctorChanging = false
  listStatus = 200
  listBody = { records: [latest, notScored, older], nextBefore: null }
  requests.length = 0
  // "Today" is fixed in 2026, so a 2026 response shows month/day only.
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-15T10:00:00+08:00'))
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
  it('reloads the active list without retaining an assignment voided by the clinic', async () => {
    const current = { ...latest, assignmentId: 'a'.repeat(64) }
    listBody = { records: [current, older], nextBefore: null }
    const first = render(<PromsCard />)
    await screen.findByText('合成示範量表')
    expect(first.container.querySelector('summary')?.textContent).toContain('12/10')
    first.unmount()
    // FHIR listing excludes every submission of the voided assignment.
    listBody = { records: [older], nextBefore: null }
    const again = render(<PromsCard />)
    await screen.findByText('合成示範量表')
    expect(again.container.querySelector('summary')?.textContent).toContain('10/05')
    expect(again.container.querySelector('[data-proms-trend]')).toBeNull()
  })

  it('discards a partial list if a receipt cursor repeats', async () => {
    listBody = { records: [latest], nextBefore: '2026-12-10T02:00:00Z' }
    await expect(listPromsResponses(MRN, new AbortController().signal, mockUser.uid)).rejects.toThrow('proms_unavailable')
    expect(requests).toHaveLength(2)
  })

  it('keeps two assignments on a day, removing the cross-version revision even across pages', async () => {
    const assignmentId = 'a'.repeat(64)
    const cursor = '2026-12-10T02:00:00Z'
    mockOwnDoctorId = 'DOC0000X'
    const draft = { ...older, assignmentId, questionnaire: { ...older.questionnaire, version: '0' } }
    const sameDay = { ...notScored, authored: '2026-12-10T08:00:00+08:00', assignmentId: 'b'.repeat(64) }
    listBody = { records: [sameDay, draft], nextBefore: null }
    ;(global.fetch as jest.Mock).mockImplementationOnce(async () => ({
      status: 200, text: async () => JSON.stringify({ records: [{ ...latest, assignmentId }], nextBefore: cursor }),
    }))
    render(<PromsCard />)
    await screen.findByText('合成示範量表')
    expect(requests[0]?.body).toEqual({ site: 'vghtpe', mrn: MRN, page_size: 50, physician_code: 'DOC0000X', before: cursor })
    const trend = document.querySelector('[data-proms-trend-scale="total"]')?.textContent
    expect(trend).toContain('12/10 不計分')
    expect(trend).toContain('→ 12/10 12')
    expect(trend).not.toContain('14')
  })
afterEach(() => jest.restoreAllMocks())

  it('shows the stored score, the date filled in and the trend, asking by the hospital 病歷號', async () => {
    render(<PromsCard />)
    expect(await screen.findByText('合成示範量表')).toBeTruthy()
    expect(requests[0]).toEqual({ path: '/proms/v1/responses/list', body: { site: 'vghtpe', mrn: MRN, page_size: 50 } })
    expect((global.fetch as jest.Mock).mock.calls[0][1].headers.Authorization).toBe('Bearer synthetic-token')
    const section = document.querySelector('[data-proms-instrument]')!
    expect(section.querySelector('summary')!.textContent).toContain('12/10')
    // Scales are named by their stored id; a scale's `total` (number of questions) is not shown as a score.
    expect(section.textContent).toContain('total 12')
    expect(section.textContent).toContain('physical 5')
    expect(section.textContent).not.toContain('physical 2')
    // Oldest to newest; the unscored one says so instead of a number.
    expect(document.querySelector('[data-proms-trend-scale="total"]')!.textContent).toBe('total：10/05 14 → 11/10 不計分（作答 1／3 題，少於 2 題） → 12/10 12')
    // A scale with a single stored value has no trend row.
    expect(document.querySelector('[data-proms-trend-scale="physical"]')).toBeNull()
  })

  it('asks with the HIS doctor code handed over, as physician_code', async () => {
    mockOwnDoctorId = 'DOC0000X'
    render(<PromsCard />)
    expect(await screen.findByText('合成示範量表')).toBeTruthy()
    expect(requests.filter(request => request.path === '/proms/v1/responses/list').map(request => request.body))
      .toEqual([{ site: 'vghtpe', mrn: MRN, page_size: 50, physician_code: 'DOC0000X' }])
  })

  it('leaves physician_code out when the code does not fit the API', async () => {
    mockOwnDoctorId = `DOC${'1'.repeat(18)}`
    render(<PromsCard />)
    expect(await screen.findByText('合成示範量表')).toBeTruthy()
    expect(requests[0].body).toEqual({ site: 'vghtpe', mrn: MRN, page_size: 50 })
  })

  it('asks again when the doctor code changes', async () => {
    mockOwnDoctorId = 'DOC0000X'
    const { rerender } = render(<PromsCard />)
    expect(await screen.findByText('合成示範量表')).toBeTruthy()
    mockOwnDoctorId = 'DOC0000Y'
    rerender(<PromsCard />)
    await waitFor(() => expect(requests.filter(request => request.path === '/proms/v1/responses/list')).toHaveLength(2))
    expect(requests.filter(request => request.path === '/proms/v1/responses/list').map(request => request.body.physician_code))
      .toEqual(['DOC0000X', 'DOC0000Y'])
    mockOwnDoctorId = null
    rerender(<PromsCard />)
    await waitFor(() => expect(requests.filter(request => request.path === '/proms/v1/responses/list')).toHaveLength(3))
    expect(requests.filter(request => request.path === '/proms/v1/responses/list')[2].body).toEqual({ site: 'vghtpe', mrn: MRN, page_size: 50 })
  })

  it('asks nothing while the record is being replaced by one with another doctor', async () => {
    mockOwnDoctorId = null
    mockDoctorChanging = true
    const { rerender } = render(<PromsCard />)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(requests).toEqual([])
    mockOwnDoctorId = 'DOC0000Y'
    mockDoctorChanging = false
    rerender(<PromsCard />)
    expect(await screen.findByText('合成示範量表')).toBeTruthy()
    expect(requests[0].body.physician_code).toBe('DOC0000Y')
  })

  it('shows "not scored" with its reason, never 0, when the latest one could not be scored', async () => {
    listBody = { records: [notScored], nextBefore: null }
    render(<PromsCard />)
    expect(await screen.findByText(/不計分/)).toBeTruthy()
    expect(screen.getByText('（作答 1／3 題，少於 2 題）')).toBeTruthy()
    expect(screen.queryByText('0')).toBeNull()
    expect(document.querySelector('[data-proms-trend]')).toBeNull()
  })

  it('puts name, every score and the date on the one clickable line; the trend and answers open from it', async () => {
    render(<PromsCard />)
    expect(await screen.findByText('合成示範量表')).toBeTruthy()
    const details = document.querySelector('details[data-proms-instrument]') as HTMLDetailsElement
    const summary = details.querySelector('summary')!
    expect(summary.textContent).toBe('合成示範量表total 12physical 512/10')
    expect(details.open).toBe(false)
    // No separate line for the answers any more.
    expect(screen.queryByText('逐題答案')).toBeNull()
    // The trend and the answers sit under the line, not on it.
    expect(summary.querySelector('[data-proms-trend]')).toBeNull()
    expect(details.querySelector('[data-proms-trend]')).not.toBeNull()
    expect(summary.textContent).not.toContain('我能輕鬆做完家事')
    expect(details.textContent).toContain('我能輕鬆做完家事')
  })

  it('separates several questionnaires, one line each', async () => {
    const other = { ...older, submissionId: '00000000-0000-4000-8000-000000000031', questionnaire: { url: 'https://example.org/Questionnaire/syn-other', version: '1.0.0' } }
    listBody = { records: [latest, other], nextBefore: null }
    render(<PromsCard />)
    await waitFor(() => expect(document.querySelectorAll('details[data-proms-instrument]')).toHaveLength(2))
    expect(document.querySelectorAll('details[data-proms-instrument] > summary')).toHaveLength(2)
  })

  it('shows the full date for a response from another year', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-05T10:00:00+08:00'))
    render(<PromsCard />)
    expect(await screen.findByText('合成示範量表')).toBeTruthy()
    expect(document.querySelector('summary')!.textContent).toContain('2026-12-10')
    expect(promsRowDay('2026-12-09T23:30:00Z', Date.parse('2026-06-01T00:00:00Z'))).toBe('12/10')
  })

  it('lists every question in order with the answer, marking skipped ones, once opened', async () => {
    render(<PromsCard />)
    fireEvent.click(await screen.findByText('合成示範量表'))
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
    ['a different Firebase account than the one shown', () => { mockAuth.currentUser = { ...mockAuth.currentUser, uid: 'someone-else' } }],
  ])('shows nothing for %s', async (_label, arrange) => {
    arrange()
    const { container } = render(<PromsCard />)
    await waitFor(() => expect(requests.length).toBeLessThanOrEqual(2))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(container.innerHTML).toBe('')
  })
})

describe('proms-api', () => {
  it('dates a response by the Taipei calendar day, whatever offset it is written with', () => {
    expect(promsDay('2026-12-09T23:30:00Z')).toBe('2026-12-10')
    expect(promsDay('2026-12-10T07:30:00+08:00')).toBe('2026-12-10')
    expect(promsDay('2026-12-10T23:59:00+08:00')).toBe('2026-12-10')
  })

  it('uses one unambiguous 病歷號 only', () => {
    expect(promsChartNumber(patient as any)).toBe(MRN)
    expect(promsChartNumber({ ...patient, identifier: [...patient.identifier, { system: 'urn:oid:his.patient.mrn', value: '1000002' }] } as any)).toBeNull()
  })

  it('without the questionnaire, still shows the answered questions', () => {
    expect(promsAnswerRows(latest as any, null).map(row => row.text)).toEqual(['我能輕鬆做完家事', '過去一週有幾天出門活動'])
  })

  it('reads the stored score as scales; not scored stays not scored', () => {
    expect(promsScales(latest.score, 2)).toEqual([{ id: 'total', status: 'scored', value: 12 }, { id: 'physical', status: 'scored', value: 5 }])
    expect(promsScales(notScored.score, 2)).toEqual([{ id: 'total', status: 'notScored', reason: 'tooFewAnswers', answered: 1, questions: 3, minAnswered: 2 }])
    // The #21 test records (schemaVersion 1).
    expect(promsScales({ status: 'scored', rule_version: '1', total: 9, subscales: { a: 4 } }, 1)).toEqual([{ id: 'total', status: 'scored', value: 9 }, { id: 'a', status: 'scored', value: 4 }])
    expect(promsScales({ status: 'not-scored', rule_version: '1', reason: 'x' }, 1)).toEqual([{ id: 'total', status: 'notScored', reason: 'x' }])
    expect(promsScales({ status: 'something-else' }, 2)).toBeNull()
    expect(promsScales(latest.score, 1)).toBeNull()
  })

  it('shows each scale on its own; one not scored does not hide the others', async () => {
    listBody = { records: [record('00000000-0000-4000-8000-000000000009', '2026-12-10T09:00:00+08:00', [
      { scaleId: 'activity', status: 'scored', score: 87.5, raw: 3.5, answered: 2, total: 3 },
      { scaleId: 'total', status: 'notScored', reason: 'tooFewAnswers', answered: 4, total: 6, minAnswered: 5 },
    ])], nextBefore: null }
    render(<PromsCard />)
    const section = await waitFor(() => { const found = document.querySelector('[data-proms-instrument]'); if (!found) throw new Error('not yet'); return found })
    expect(section.textContent).toContain('activity 87.5')
    expect(section.textContent).toContain('total 不計分（作答 4／6 題，少於 5 題）')
  })

  it('keeps the history of a scale the latest response no longer carries', async () => {
    const scored = (scaleId: string, score: number) => ({ scaleId, status: 'scored', score, raw: score, answered: 3, total: 3 })
    listBody = { records: [
      record('00000000-0000-4000-8000-000000000013', '2026-12-10T09:00:00+08:00', [scored('total', 12)]),
      record('00000000-0000-4000-8000-000000000012', '2026-11-10T09:00:00+08:00', [scored('activity', 50), scored('total', 13)]),
      record('00000000-0000-4000-8000-000000000011', '2026-10-05T09:00:00+08:00', [scored('activity', 40), scored('total', 14)]),
    ], nextBefore: null }
    render(<PromsCard />)
    const section = await waitFor(() => { const found = document.querySelector('[data-proms-instrument]'); if (!found) throw new Error('not yet'); return found })
    expect(section.textContent).not.toContain('activity 50')
    expect(section.querySelector('[data-proms-trend-scale="total"]')!.textContent).toBe('total：10/05 14 → 11/10 13 → 12/10 12')
    expect(section.querySelector('[data-proms-trend-scale="activity"]')!.textContent).toBe('activity：10/05 40 → 11/10 50')
  })

  it('counts only the last one sent when the patient changed their answers the same day', async () => {
    const scored = (score: number) => [{ scaleId: 'total', status: 'scored', score, raw: score, answered: 3, total: 3 }]
    const changed = record('00000000-0000-4000-8000-000000000022', '2026-12-10T09:20:00+08:00', scored(10),
      [{ linkId: 'q7', text: '過去一週有幾天出門活動', answer: [{ valueInteger: 3 }] }])
    const first = record('00000000-0000-4000-8000-000000000021', '2026-12-10T09:00:00+08:00', scored(12),
      [{ linkId: 'q7', text: '過去一週有幾天出門活動', answer: [{ valueInteger: 0 }] }])
    listBody = { records: [first, changed, older], nextBefore: null }
    render(<PromsCard />)
    const section = await waitFor(() => { const found = document.querySelector('[data-proms-instrument]'); if (!found) throw new Error('not yet'); return found })
    expect(section.textContent).toContain('total 10')
    expect(section.textContent).not.toContain('total 12')
    expect(section.querySelector('[data-proms-trend-scale="total"]')!.textContent).toBe('10/05 14 → 12/10 10')
    expect(screen.getByText('3')).toBeTruthy()
    expect(screen.queryByText('0')).toBeNull()
  })

  it('names each scale by its stored name, on the line and in the history, and falls back to the id without one', async () => {
    const named = (score: number, name?: string) => ({ scaleId: 'total', ...(name ? { name } : {}), status: 'scored', score, raw: score, answered: 3, total: 3 })
    listBody = { records: [
      record('00000000-0000-4000-8000-000000000043', '2026-12-10T09:00:00+08:00', [named(12, '總分'),
        { scaleId: 'physical', name: '身體功能', status: 'notScored', reason: 'tooFewAnswers', answered: 1, total: 3, minAnswered: 2 }]),
      record('00000000-0000-4000-8000-000000000042', '2026-11-10T09:00:00+08:00', [named(13), { scaleId: 'physical', status: 'scored', score: 4, raw: 4, answered: 3, total: 3 }]),
      record('00000000-0000-4000-8000-000000000041', '2026-10-05T09:00:00+08:00', [named(14)]),
    ], nextBefore: null }
    render(<PromsCard />)
    const section = await waitFor(() => { const found = document.querySelector('[data-proms-instrument]'); if (!found) throw new Error('not yet'); return found })
    // A no-break space ties a named score to the name's last line, so the number never wraps onto a line of its own.
    expect(section.querySelector('summary')!.textContent).toBe('合成示範量表總分\u00a012身體功能\u00a0不計分（作答 1／3 題，少於 2 題）12/10')
    expect(section.querySelector('[data-proms-trend-scale="total"]')!.textContent).toBe('總分：10/05 14 → 11/10 13 → 12/10 12')
    expect(section.querySelector('[data-proms-trend-scale="physical"]')!.textContent).toBe('身體功能：11/10 4 → 12/10 不計分（作答 1／3 題，少於 2 題）')
  })

  it('ignores a malformed name or item score instead of hiding the record', async () => {
    listBody = { records: [{ ...latest, score: { ...latest.score,
      scales: [{ ...latest.score.scales[0], name: 42 }, { ...latest.score.scales[1], name: '   ' }],
      items: [{ linkId: 'q1', counted: 'often' }, { linkId: 'q7' }, null, { linkId: 'q7', counted: 2 }],
    } }], nextBefore: null }
    render(<PromsCard />)
    const section = await waitFor(() => { const found = document.querySelector('[data-proms-instrument]'); if (!found) throw new Error('not yet'); return found })
    expect(section.querySelector('summary')!.textContent).toBe('合成示範量表total 12physical 512/10')
    expect(section.querySelector('[data-proms-answer="q1"] [data-proms-item-score]')).toBeNull()
    expect(section.querySelector('[data-proms-answer="q7"] [data-proms-item-score]')!.textContent).toBe('得分 2')
  })

  it('reads stored names and item scores only where they are well formed', () => {
    expect(promsScales({ scales: [{ scaleId: 'total', name: ' 總分 ', status: 'scored', score: 1, answered: 1, total: 1 }] }, 2)).toEqual([{ id: 'total', name: '總分', status: 'scored', value: 1 }])
    expect(promsScales({ scales: [{ scaleId: 'total', name: 'a'.repeat(81), status: 'scored', score: 1, answered: 1, total: 1 }] }, 2)).toEqual([{ id: 'total', status: 'scored', value: 1 }])
    expect(promsScales({ scales: [{ scaleId: 'total', name: '總\n分', status: 'scored', score: 1, answered: 1, total: 1 }] }, 2)).toEqual([{ id: 'total', status: 'scored', value: 1 }])
    expect([...promsItemScores({ items: [{ linkId: 'q1', counted: 4 }, { linkId: 'q2', counted: Infinity }, { linkId: 'q1', counted: 9 }] }, 2)]).toEqual([['q1', 4]])
    expect(promsItemScores({ items: [{ linkId: 'q1', counted: 4 }] }, 1).size).toBe(0)
    expect(promsItemScores(null, 2).size).toBe(0)
    expect(promsItemScores({ items: 'not a list' }, 2).size).toBe(0)
  })

  it('leaves out a response whose score shape it cannot read', async () => {
    listBody = { records: [{ ...latest, score: { status: 'unknown-shape' } }, older], nextBefore: null }
    render(<PromsCard />)
    expect(await screen.findByText('10/05')).toBeTruthy()
    expect(screen.queryByText('12/10')).toBeNull()
  })
})

describe('answers with every choice', () => {
  const frequency = [['never', '從不'], ['rarely', '很少'], ['sometimes', '有時'], ['often', '經常'], ['always', '總是']]
  const options = frequency.map(([code, display]) => choice(code, display))
  const withOptions = {
    ...questionnaire,
    item: [
      { linkId: 'activity', type: 'group', text: '日常活動', item: [
        { linkId: 'q1', type: 'choice', text: '我能輕鬆做完家事', answerOption: options },
        { linkId: 'q2', type: 'choice', text: '我能出門散步十分鐘', answerOption: options },
      ] },
      { linkId: 'q7', type: 'integer', text: '過去一週有幾天出門活動' },
    ],
  }

  it('lists every choice in the questionnaire\'s order and marks the chosen one, not by colour alone', async () => {
    const plain = global.fetch as jest.Mock
    global.fetch = jest.fn(async (url: string, init: any) => new URL(url).pathname === '/proms/v1/questionnaires/read'
      ? { status: 200, text: async () => JSON.stringify(withOptions) }
      : plain(url, init)) as any
    listBody = { records: [latest], nextBefore: null }
    render(<PromsCard />)
    const q1 = await waitFor(() => { const found = document.querySelector('[data-proms-answer="q1"]'); if (!found) throw new Error('not yet'); return found })
    expect([...q1.querySelectorAll('li')].map(chip => chip.textContent)).toEqual(['從不', '很少', '有時', '經常（已選）', '總是'])
    expect([...q1.querySelectorAll('[data-proms-option-chosen]')].map(chip => chip.textContent)).toEqual(['經常（已選）'])
    expect(q1.querySelector('[data-proms-option-chosen] svg')).not.toBeNull()
    // Skipped: every choice, none marked, and 未答.
    const q2 = document.querySelector('[data-proms-answer="q2"]')!
    expect(q2.querySelectorAll('li')).toHaveLength(5)
    expect(q2.querySelector('[data-proms-option-chosen]')).toBeNull()
    expect(q2.textContent).toContain('未答')
    // A question without choices keeps the answer as before.
    expect(document.querySelector('[data-proms-answer="q7"]')!.textContent).toBe('3.過去一週有幾天出門活動0')
  })

  it('shows each question\'s stored score on its right when the record carries one, and nothing otherwise', async () => {
    const plain = global.fetch as jest.Mock
    global.fetch = jest.fn(async (url: string, init: any) => new URL(url).pathname === '/proms/v1/questionnaires/read'
      ? { status: 200, text: async () => JSON.stringify(withOptions) }
      : plain(url, init)) as any
    // A reversed question stored as 1 although the patient chose 經常: shown as stored, not worked out.
    listBody = { records: [{ ...latest, score: { ...latest.score, items: [{ linkId: 'q1', counted: 1 }, { linkId: 'q7', counted: 0 }] } }], nextBefore: null }
    render(<PromsCard />)
    const q1 = await waitFor(() => { const found = document.querySelector('[data-proms-answer="q1"]'); if (!found) throw new Error('not yet'); return found })
    expect(q1.querySelector('[data-proms-item-score]')!.textContent).toBe('得分 1')
    expect(document.querySelector('[data-proms-answer="q7"]')!.textContent).toBe('3.過去一週有幾天出門活動0得分 0')
    // q2 has no stored score: no score, nothing inferred.
    expect(document.querySelector('[data-proms-answer="q2"] [data-proms-item-score]')).toBeNull()
    expect(document.body.textContent).not.toMatch(/計入|總分/)
  })

  it('matches a choice by code, and by system when both carry one', () => {
    const often = choice('often', '經常')
    expect(promsSameAnswer(often, often)).toBe(true)
    expect(promsSameAnswer({ valueCoding: { code: 'often' } }, often)).toBe(true)
    expect(promsSameAnswer({ valueCoding: { system: 'https://example.org/other', code: 'often' } }, often)).toBe(false)
    expect(promsSameAnswer({ valueInteger: 2 }, { valueInteger: 2 })).toBe(true)
    expect(promsSameAnswer({ valueInteger: 2 }, often)).toBe(false)
  })
})
