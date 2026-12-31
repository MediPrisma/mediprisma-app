import { fireEvent, render, screen, within } from '@testing-library/react'
import { zhTW } from '@/src/shared/i18n/locales/zh-TW'
import { LastOutpatientCard } from '@/features/clinical-summary/last-outpatient'

const mockShowDetail = jest.fn()
// The doctor code the active hand-off carried (北榮懷爾抓抓); null when it carried none.
let mockOwnDoctorId: string | null = null
let mockClinicalData: Record<string, unknown> = {}

jest.mock('@/src/application/providers/language.provider', () => ({
  useLanguage: () => ({ locale: 'zh-TW', t: jest.requireActual('@/src/shared/i18n/locales/zh-TW').zhTW }),
}))

jest.mock('@/src/application/providers/audience.provider', () => ({
  useAudience: () => ({ audience: 'medical' }),
}))

jest.mock('@/src/application/providers/right-detail.provider', () => ({
  useOptionalRightDetail: () => ({ detail: null, showDetail: mockShowDetail }),
}))

jest.mock('@/src/application/hooks/use-hospital-capture-reasons.hook', () => ({
  ...jest.requireActual('@/src/application/hooks/use-hospital-capture-reasons.hook'),
  useOwnDoctorId: () => mockOwnDoctorId,
}))

jest.mock('@/src/application/hooks/clinical-data/use-clinical-data-query.hook', () => ({
  useClinicalData: () => mockClinicalData,
}))

// The report row is the reports tab's own component; here it only has to show
// which report landed under the visit and whether it starts open.
jest.mock('@/features/clinical-summary/reports/components/ReportRow', () => ({
  ReportRow: ({ row, defaultOpen }: { row: { id: string; title: string; effectiveDate?: string }; defaultOpen: string[] }) => (
    <div data-testid="report-row" data-date={row.effectiveDate} data-open={String(defaultOpen.includes(row.id))}>{row.title}</div>
  ),
}))

// Days show their year only when it is not this year; pin "today" so the
// fixture's 2026 days read as this year. Only Date is faked.
beforeAll(() => {
  jest.useFakeTimers({
    now: new Date('2026-11-07T12:00:00+08:00'),
    doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate',
      'queueMicrotask', 'nextTick', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
      'cancelIdleCallback', 'hrtime', 'performance'],
  })
})
afterAll(() => jest.useRealTimers())

// Radix Select needs these in jsdom.
beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
const openSelect = (trigger: HTMLElement) => fireEvent.keyDown(trigger, { key: 'Enter' })

// The visit the list has selected.
const shownVisit = () => within(screen.getByRole('group', { name: zhTW.lastOutpatient.visitPicker })).getByRole('button', { pressed: true })

// Pick a visit from the list by its day.
const openVisit = (day: string) => fireEvent.click(
  within(screen.getByRole('group', { name: zhTW.lastOutpatient.visitPicker })).getByRole('button', { name: new RegExp(day) }),
)

// The physician filter above the visit list.
const physicianFilter = () => screen.getByRole('combobox', { name: zhTW.lastOutpatient.physicianFilter })

// A lab row of the results table, found by the figure it shows.
const rowWith = (figure: string) => screen.queryAllByRole('row').find((row) => row.textContent?.includes(figure))

// The fold button on the category heading above a lab row.
const categoryHeading = (figure: string) =>
  rowWith(figure)!.closest('[role="rowgroup"]')!.querySelector('button[aria-expanded]') as HTMLElement

const HOSPITAL_META = {
  source: 'https://web9.vghtpe.gov.tw/emr/qemr/',
  tag: [{ system: 'urn:wildcatch:source', code: 'vghtpe-outpatient-supplement' }],
}
const CLOUD_META = { source: 'https://medcloud2.nhi.gov.tw/imme0008/IMME0008S01' }

// HIS writes each visit's physician with the staff code; the screen shows the name only.
const CODES: Record<string, string> = { 陳怡君: 'DOC1234A', 李建國: 'DOC5678B' }
const encounter = (id: string, meta: any, date: string, department?: string, physician?: string, code = physician && CODES[physician]) => ({
  resourceType: 'Encounter',
  id,
  meta,
  status: 'finished',
  class: { code: 'AMB' },
  subject: { reference: 'Patient/p1' },
  period: { start: `${date}T09:00:00+08:00` },
  ...(department ? { serviceType: { text: department } } : {}),
  ...(physician ? { participant: [{ individual: { display: code ? `${physician} (${code})` : physician } }] } : {}),
})

const lab = (
  id: string,
  loinc: string,
  text: string,
  value: number,
  unit: string,
  date: string,
  encounterId: string,
  extra: Record<string, unknown> = {},
) => ({
  resourceType: 'Observation',
  id,
  meta: HOSPITAL_META,
  status: 'final',
  category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }],
  code: { coding: [{ system: 'http://loinc.org', code: loinc, display: text }], text },
  valueQuantity: { value, unit },
  effectiveDateTime: `${date}T09:40:00+08:00`,
  encounter: { reference: `Encounter/${encounterId}` },
  ...extra,
})

function chart() {
  return {
    encounters: [
      encounter('h-old', HOSPITAL_META, '2026-07-10', '心臟內科', '陳怡君'),
      encounter('h-mine', HOSPITAL_META, '2026-10-09', '心臟內科', '陳怡君'),
      encounter('h-other', HOSPITAL_META, '2026-10-20', '腎臟內科', '李建國'),
      encounter('cloud-newest', CLOUD_META, '2026-10-25', '家醫科'),
    ],
    observations: [
      lab('cr-old', '2160-0', 'Creatinine', 1.12, 'mg/dL', '2026-07-10', 'h-old'),
      lab('cr-now', '2160-0', 'Creatinine', 1.26, 'mg/dL', '2026-10-09', 'h-mine', {
        referenceRange: [{ low: { value: 0.7, unit: 'mg/dL' }, high: { value: 1.3, unit: 'mg/dL' } }],
      }),
      lab('hb-now', '718-7', 'Hemoglobin', 12.6, 'g/dL', '2026-10-09', 'h-mine', {
        referenceRange: [{ low: { value: 13.5, unit: 'g/dL' }, high: { value: 17.5, unit: 'g/dL' } }],
        interpretation: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation', code: 'L' }] }],
      }),
      // No source flag: abnormal only by its reference range.
      lab('bnp-now', '33762-6', 'NT-proBNP', 612, 'pg/mL', '2026-10-09', 'h-mine', {
        referenceRange: [{ high: { value: 125, unit: 'pg/mL' } }],
      }),
      // Same day, but import only inferred the link: not ordered at this visit.
      lab('glu-inferred', '1558-6', 'Glucose AC', 108, 'mg/dL', '2026-10-09', 'h-mine', { _encounterInferred: true }),
      lab('k-other', '2823-3', 'Potassium', 4.6, 'mmol/L', '2026-10-20', 'h-other'),
      // A combined draw: one request served both clinics' orders, so the
      // result carries no single encounter, only its orders' visits.
      { ...lab('tsh-shared', '3016-3', 'TSH', 2.2, 'uIU/mL', '2026-10-20', 'h-other'), encounter: undefined, _orderEncounterIds: ['h-other', 'h-mine'] },
    ],
    diagnosticReports: [{
      resourceType: 'DiagnosticReport',
      id: 'echo-1',
      meta: HOSPITAL_META,
      status: 'final',
      code: { text: 'Echocardiography' },
      conclusion: 'Mildly reduced LV systolic function, LVEF 48%.',
      effectiveDateTime: '2026-10-14T10:00:00+08:00',
      encounter: { reference: 'Encounter/h-mine' },
    }],
    conditions: [],
    resourceReady: { encounters: true, diagnosticReports: true, observations: true, conditions: true },
  }
}

function comparisonChart() {
  return {
    ...chart(),
    encounters: [
      encounter('mine', HOSPITAL_META, '2026-10-09', '內科', '陳怡君'),
      encounter('later', HOSPITAL_META, '2026-10-20', '腎臟內科', '李建國'),
    ],
    diagnosticReports: [],
    observations: [
      lab('cr-blood-old', '2160-0', 'Creatinine', 0.84, 'mg/dL', '2026-03-01', 'old'),
      lab('cr-urine-old', '2161-8', 'Creatinine', 83, 'mg/dL', '2026-09-02', 'old'),
      lab('cr-blood', '2160-0', 'Creatinine', 0.92, 'mg/dL', '2026-10-09', 'mine'),
      lab('urine-old', '5792-7', 'Glucose', 50, 'mg/dL', '2026-04-01', 'old'),
      lab('serum-old', '2345-7', 'Glucose', 107, 'mg/dL', '2026-05-02', 'old'),
      lab('fast-old', '1558-6', 'Glu-AC', 98, 'mg/dL', '2026-06-03', 'old'),
      lab('a1c-old', '4548-4', 'HbA1c', 6.1, '%', '2026-07-04', 'old'),
      lab('serum', '2345-7', 'Glucose', 115, 'mg/dL', '2026-10-09', 'mine'),
      lab('fast', '1558-6', 'Glu-AC', 103, 'mg/dL', '2026-10-09', 'mine'),
      lab('a1c', '4548-4', 'HbA1c', 7.2, '%', '2026-10-09', 'mine'),
      lab('urine', '5792-7', 'Glucose', 100, 'mg/dL', '2026-10-20', 'later'),
    ],
  }
}

describe('LastOutpatientCard', () => {
  beforeEach(() => {
    mockOwnDoctorId = null
    mockClinicalData = chart()
    mockShowDetail.mockClear()
  })

  it('keeps blood and urine tests, fasting glucose and HbA1c separate in both visit scopes', () => {
    mockClinicalData = comparisonChart()
    mockOwnDoctorId = 'DOC1234A'
    render(<LastOutpatientCard />)
    const check = (id: string, current: string, previous: string) => {
      const row = document.querySelector('[data-detail-source-id="last-outpatient:observation-longitudinal:' + id + '"]')?.closest('[role="row"]')
      expect(row).toBeTruthy()
      const cells = within(row as HTMLElement).getAllByRole('cell')
      expect(cells[1]).toHaveTextContent(current)
      expect(cells[3].firstElementChild?.textContent).toBe(previous)
    }
    check('urine', '100', '50')
    check('cr-blood', '0.92', '0.84')
    check('serum', '115', '107')
    check('fast', '103', '98')
    check('a1c', '7.2', '6.1')
    fireEvent.click(screen.getByRole('button', { name: zhTW.lastOutpatient.scopeSingle }))
    check('cr-blood', '0.92', '0.84')
    check('serum', '115', '107')
    check('fast', '103', '98')
    check('a1c', '7.2', '6.1')
    openVisit('10/20')
    check('urine', '100', '50')
  })

  it('skips an incompatible HbA1c result and keeps both scales in the visit summary', () => {
    mockOwnDoctorId = 'DOC1234A'
    const data = comparisonChart()
    data.observations.push(
      lab('ifcc', '59261-8', 'HbA1c', 52, 'mmol/mol', '2026-09-04', 'mine'),
    )
    mockClinicalData = data
    render(<LastOutpatientCard />)
    const previous = (id: string) => {
      const row = document.querySelector('[data-detail-source-id="last-outpatient:observation-longitudinal:' + id + '"]')!.closest('[role="row"]')!
      return row.querySelectorAll('[role="cell"]')[3].firstElementChild?.textContent
    }
    expect(previous('a1c')).toBe('6.1')
    expect(previous('ifcc')).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: zhTW.lastOutpatient.scopeSingle }))
    expect(previous('a1c')).toBe('6.1')
    expect(previous('ifcc')).toBeUndefined()
  })

  it('preserves both result limits in the current and previous columns', () => {
    const data = comparisonChart()
    data.observations.push(
      lab('limit-old', '1988-5', 'CRP', 0.1, 'mg/L', '2026-04-01', 'old',
        { valueQuantity: { comparator: '<', value: 0.1, unit: 'mg/L' } }),
      lab('limit', '1988-5', 'CRP', 0.2, 'mg/L', '2026-10-20', 'later',
        { valueQuantity: { comparator: '<=', value: 0.2, unit: 'mg/L' } }),
    )
    mockClinicalData = data
    render(<LastOutpatientCard />)
    const cells = within(rowWith('0.2')!).getAllByRole('cell')
    expect(cells[1].querySelector('.font-semibold')).toHaveTextContent('<=0.2')
    expect(cells[1]).toHaveTextContent('mg/L')
    expect(cells[3]).toHaveTextContent('<0.1')
  })

  it('opens on the latest hospital outpatient visit, never a newer cloud visit', () => {
    render(<LastOutpatientCard />)
    const card = screen.getByTestId('last-outpatient')
    expect(shownVisit()).toHaveTextContent('2026/10/20')
    expect(within(card).getByText('腎臟內科')).toBeInTheDocument()
    expect(screen.queryByText('2026/10/25')).not.toBeInTheDocument()
    expect(rowWith('4.6')).toBeTruthy()
    // The shared result is under this visit too.
    expect(rowWith('2.2')).toBeTruthy()
  })

  it('shows what the picked visit ordered, including a later echo, and marks the clinician’s own visit', () => {
    mockOwnDoctorId = 'DOC1234A'
    render(<LastOutpatientCard />)
    fireEvent.click(screen.getByRole('button', { name: zhTW.lastOutpatient.scopeSingle }))

    expect(shownVisit()).toHaveTextContent('2026/10/09')
    expect(screen.getByText('陳怡君（您）')).toBeInTheDocument()
    expect(rowWith('1.26')).toBeTruthy()
    expect(rowWith('1.26')?.textContent).toMatch(/1\.12/)
    expect(screen.getByTestId('report-row')).toHaveTextContent('Echocardiography')
    expect(screen.getByTestId('report-row')).toHaveAttribute('data-open', 'true')
    // Ordered elsewhere, or only date-matched: not part of this visit.
    expect(rowWith('4.6')).toBeUndefined()
    expect(rowWith('108')).toBeUndefined()
    expect(screen.getByText(/開立 5 項/)).toBeInTheDocument()
    expect(screen.getByText(/1 項與其他門診合併採檢/)).toBeInTheDocument()
    expect(rowWith('2.2')).toBeTruthy()
    // Hb is flagged L by the source: abnormal by its flag, with the code shown.
    expect(screen.getByText('異常 2')).toBeInTheDocument()
    expect(screen.getByText('L')).toBeInTheDocument()
  })

  it('filters labs to abnormal results and keeps the free-text reports', () => {
    mockOwnDoctorId = 'DOC1234A'
    render(<LastOutpatientCard />)
    openVisit('2026/10/09')
    fireEvent.click(screen.getByRole('button', { name: '異常' }))

    expect(screen.getByRole('button', { name: '異常' })).toHaveAttribute('aria-pressed', 'true')
    expect(rowWith('1.26')).toBeUndefined()
    expect(rowWith('12.6')).toBeTruthy()
    expect(rowWith('612')).toBeTruthy()
    expect(screen.getByLabelText(zhTW.reports.referenceComparison.above)).toHaveTextContent('↑')
    expect(screen.getByTestId('report-row')).toBeInTheDocument()
  })

  it('opens every lab category, and folds one from its heading without losing its counts', () => {
    render(<LastOutpatientCard />)
    openVisit('2026/10/09')
    const table = screen.getByRole('table')
    const headings = within(table).getAllByRole('button', { expanded: true })
    expect(headings.length).toBeGreaterThan(0)
    expect(within(table).queryByRole('button', { expanded: false })).not.toBeInTheDocument()

    const heading = categoryHeading('12.6')
    fireEvent.click(heading)
    expect(heading).toHaveAttribute('aria-expanded', 'false')
    expect(rowWith('12.6')).toBeUndefined()
    // The folded heading still says how many results it holds and how many are abnormal.
    expect(heading.textContent).toMatch(/\d+ 項/)
    expect(heading.textContent).toMatch(/異常 \d+/)
    // The visit's own total is untouched.
    expect(screen.getByText('異常 2')).toBeInTheDocument()

    fireEvent.click(heading)
    expect(heading).toHaveAttribute('aria-expanded', 'true')
    expect(rowWith('12.6')).toBeTruthy()
  })

  it('opens every category again on another visit', () => {
    render(<LastOutpatientCard />)
    openVisit('2026/10/09')
    fireEvent.click(categoryHeading('12.6'))
    expect(rowWith('12.6')).toBeUndefined()
    openVisit('2026/10/20')
    openVisit('2026/10/09')
    expect(rowWith('12.6')).toBeTruthy()
  })

  it('lists every physician by default and narrows the list to one physician', () => {
    render(<LastOutpatientCard />)
    expect(physicianFilter()).toHaveTextContent(zhTW.lastOutpatient.physicianFilterAll)
    // Without a doctor code no visit is anyone's own.
    expect(screen.queryByText(/（您）/)).not.toBeInTheDocument()

    openSelect(physicianFilter())
    const options = screen.getAllByRole('option').map((option) => option.textContent)
    expect(options).toEqual([`${zhTW.lastOutpatient.physicianFilterAll}3`, '陳怡君2', '李建國1'])
    fireEvent.click(screen.getByRole('option', { name: /陳怡君/ }))

    const list = screen.getByRole('group', { name: zhTW.lastOutpatient.visitPicker })
    expect(within(list).getAllByRole('button').map((button) => button.textContent)).toEqual([
      expect.stringMatching(/2026\/10\/09/),
      expect.stringMatching(/2026\/07\/10/),
    ])
    // The shown visit moves to that physician's latest.
    expect(shownVisit()).toHaveTextContent('2026/10/09')
    expect(rowWith('1.26')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: zhTW.lastOutpatient.physicianFilterClear }))
    expect(within(list).getAllByRole('button')).toHaveLength(3)
    expect(physicianFilter()).toHaveTextContent(zhTW.lastOutpatient.physicianFilterAll)
  })

  it('keeps the picked visit when the filter still lists it', () => {
    render(<LastOutpatientCard />)
    openVisit('2026/07/10')
    openSelect(physicianFilter())
    fireEvent.click(screen.getByRole('option', { name: /陳怡君/ }))
    expect(shownVisit()).toHaveTextContent('2026/07/10')
  })

  it('follows the shown visit across filter changes, not an earlier pick', () => {
    render(<LastOutpatientCard />)
    openVisit('2026/07/10')
    openSelect(physicianFilter())
    fireEvent.click(screen.getByRole('option', { name: /李建國/ }))
    expect(shownVisit()).toHaveTextContent('2026/10/20')

    // The 07/10 pick is gone: back on 陳怡君, her latest visit opens.
    openSelect(physicianFilter())
    fireEvent.click(screen.getByRole('option', { name: /陳怡君/ }))
    expect(shownVisit()).toHaveTextContent('2026/10/09')

    // Clearing the filter keeps the visit on screen.
    fireEvent.click(screen.getByRole('button', { name: zhTW.lastOutpatient.physicianFilterClear }))
    expect(shownVisit()).toHaveTextContent('2026/10/09')
  })

  it('lists the clinician first in the filter, marked as theirs', () => {
    mockOwnDoctorId = 'DOC5678B'
    render(<LastOutpatientCard />)
    openSelect(physicianFilter())
    const options = screen.getAllByRole('option').map((option) => option.textContent)
    expect(options.slice(1)).toEqual(['李建國（您）1', '陳怡君2'])
  })

  it('never takes a namesake with another code for the viewing doctor, in the list or the filter', () => {
    mockOwnDoctorId = 'DOC1234A'
    const data = chart()
    data.encounters.push(encounter('h-namesake', HOSPITAL_META, '2026-10-15', '家醫科', '陳怡君', 'DOC9999Z'))
    mockClinicalData = data
    render(<LastOutpatientCard />)
    // Opens on the own 10/09 visit, not the namesake's later one.
    expect(shownVisit()).toHaveTextContent('2026/10/09')
    const list = screen.getByRole('group', { name: zhTW.lastOutpatient.visitPicker })
    expect(within(list).getByRole('button', { name: /2026\/10\/15/ })).not.toHaveTextContent('（您）')
    expect(within(list).getByRole('button', { name: /2026\/10\/09/ })).toHaveTextContent('陳怡君（您）')

    // Two options, each with its own count, told apart by department; only the own one is marked.
    openSelect(physicianFilter())
    expect(screen.getAllByRole('option').map((option) => option.textContent).slice(1))
      .toEqual(['陳怡君・心臟內科（您）2', '李建國1', '陳怡君・家醫科1'])
    fireEvent.click(screen.getByRole('option', { name: /心臟內科（您）/ }))
    expect(within(list).getAllByRole('button').map((button) => button.textContent)).toEqual([
      expect.stringMatching(/2026\/10\/09/),
      expect.stringMatching(/2026\/07\/10/),
    ])
  })

  it('keeps namesakes apart when one has no staff code, naming the code only when departments do not differ', () => {
    const data = chart()
    data.encounters.push(encounter('h-nocode', HOSPITAL_META, '2026-10-15', '心臟內科', '陳怡君', ''))
    mockClinicalData = data
    render(<LastOutpatientCard />)
    openSelect(physicianFilter())
    expect(screen.getAllByRole('option').map((option) => option.textContent).slice(1))
      .toEqual(['陳怡君・DOC1234A2', '李建國1', '陳怡君1'])
  })

  it('marks no visit and opens the newest when the hand-off carried no code', () => {
    render(<LastOutpatientCard />)
    expect(shownVisit()).toHaveTextContent('2026/10/20')
    expect(screen.queryByText(/（您）/)).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: zhTW.lastOutpatient.scopeLabel })).not.toBeInTheDocument()
  })

  it('hides the filter when every visit has the same physician', () => {
    const data = chart()
    mockClinicalData = { ...data, encounters: data.encounters.filter((e: any) => e.id !== 'h-other') }
    render(<LastOutpatientCard />)
    expect(screen.queryByRole('combobox', { name: zhTW.lastOutpatient.physicianFilter })).not.toBeInTheDocument()
  })

  it('opens the shared trend pane for a lab result', () => {
    render(<LastOutpatientCard />)
    openVisit('2026/10/09')
    const row = rowWith('1.26')!
    fireEvent.click(within(row).getByRole('button', { name: '查看趨勢' }))
    expect(mockShowDetail).toHaveBeenCalledWith(expect.objectContaining({
      sourceId: 'last-outpatient:observation-longitudinal:cr-now',
    }))
  })

  it('names the usual 本次 and 前次 days in the column headings, and dates only a result from another day', () => {
    const { unmount } = render(<LastOutpatientCard />)
    openVisit('2026/10/09')
    const headers = () => screen.getAllByRole('columnheader').map((header) => header.textContent)
    expect(headers()).toEqual(expect.arrayContaining(['本次10/09', '前次07/10']))
    expect(within(rowWith('1.26')!).getAllByRole('cell')[1]).not.toHaveTextContent('10/09')
    expect(within(rowWith('1.26')!).getAllByRole('cell')[3]).toHaveTextContent(/^1\.12$/)
    unmount()

    const data = chart()
    mockClinicalData = {
      ...data,
      observations: data.observations.map((o: any) => o.id === 'cr-now' ? { ...o, effectiveDateTime: '2026-10-12T08:10:00+08:00' } : o),
    }
    render(<LastOutpatientCard />)
    openVisit('2026/10/09')
    expect(headers()).toEqual(expect.arrayContaining(['本次10/09']))
    expect(within(rowWith('1.26')!).getAllByRole('cell')[1]).toHaveTextContent(/1\.26.*10\/12/)
    expect(within(rowWith('12.6')!).getAllByRole('cell')[1]).not.toHaveTextContent('10/09')
  })

  it('adds the year to a day from another year', () => {
    const data = chart()
    mockClinicalData = {
      ...data,
      observations: data.observations.map((o: any) => o.id === 'cr-old' ? { ...o, effectiveDateTime: '2025-12-10T08:10:00+08:00' } : o),
    }
    render(<LastOutpatientCard />)
    openVisit('2026/10/09')
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual(expect.arrayContaining(['前次25/12/10']))
  })

  it('lists every hospital visit, any physician, and switches to one', () => {
    mockOwnDoctorId = 'DOC1234A'
    render(<LastOutpatientCard />)
    const list = screen.getByRole('group', { name: zhTW.lastOutpatient.visitPicker })
    const visits = within(list).getAllByRole('button').map((button) => button.textContent)
    expect(visits).toHaveLength(3)
    expect(visits[0]).toMatch(/2026\/10\/20.*腎臟內科.*李建國/)
    expect(visits[1]).toMatch(/2026\/10\/09.*陳怡君（您）/)
    // A visit with no linked result says so.
    expect(visits[2]).toMatch(/2026\/07\/10/)
    expect(visits.some((text) => text?.includes('2026/10/25'))).toBe(false)

    fireEvent.click(within(list).getByRole('button', { name: /2026\/10\/20/ }))
    expect(shownVisit()).toHaveTextContent('2026/10/20')
    expect(rowWith('4.6')).toBeTruthy()
    expect(rowWith('1.26')).toBeUndefined()
  })

  it('names only the clinic in the visit list and keeps the room code and session in the header', () => {
    const data = chart()
    mockClinicalData = {
      ...data,
      encounters: data.encounters.map((e: any) => e.id === 'h-other' ? { ...e, serviceType: { text: '003(心臟內科上午)' } } : e),
    }
    render(<LastOutpatientCard />)
    const list = screen.getByRole('group', { name: zhTW.lastOutpatient.visitPicker })
    const chip = within(list).getByRole('button', { name: /2026\/10\/20/ })
    expect(chip).toHaveTextContent('心臟內科 · 李建國')
    expect(chip).not.toHaveTextContent('003')
    expect(chip).toHaveAttribute('title', '2026/10/20 · 003(心臟內科上午) · 李建國')

    fireEvent.click(chip)
    expect(screen.getAllByText('003(心臟內科上午)').length).toBeGreaterThan(0)
  })

  it('mutes a visit with nothing linked yet, and says whether it ordered anything', () => {
    const data = { ...chart(), observations: chart().observations.filter((o: any) => o.id !== 'cr-old') }
    const oldVisit = () => within(screen.getByRole('group', { name: zhTW.lastOutpatient.visitPicker })).getByRole('button', { name: /2026\/07\/10/ })
    // No order count (an earlier import): unknown, so only "no results".
    mockClinicalData = data
    const first = render(<LastOutpatientCard />)
    expect(oldVisit()).toHaveTextContent(zhTW.lastOutpatient.noResults)
    expect(oldVisit()).not.toHaveTextContent(zhTW.lastOutpatient.noOrders)
    first.unmount()

    // A recorded count of zero: it ordered nothing.
    mockClinicalData = { ...data, encounters: data.encounters.map((visit: any) => visit.id === 'h-old' ? { ...visit, _orderCount: 0 } : visit) }
    const { unmount } = render(<LastOutpatientCard />)
    expect(oldVisit()).toHaveTextContent(zhTW.lastOutpatient.noOrders)
    unmount()

    // It wrote an order, and nothing has come back for it.
    mockClinicalData = { ...data, encounters: data.encounters.map((visit: any) => visit.id === 'h-old' ? { ...visit, _orderCount: 1 } : visit) }
    render(<LastOutpatientCard />)
    const list = screen.getByRole('group', { name: zhTW.lastOutpatient.visitPicker })
    expect(within(list).getByRole('button', { name: /2026\/07\/10/ })).toHaveTextContent(zhTW.lastOutpatient.noResults)
    expect(within(list).getByRole('button', { name: /2026\/07\/10/ })).not.toHaveTextContent(zhTW.lastOutpatient.noOrders)
    expect(within(list).getByRole('button', { name: /2026\/10\/09/ })).not.toHaveTextContent(zhTW.lastOutpatient.noResults)
  })

  it('counts each visit’s items the way the summary does, and groups visits by year', () => {
    render(<LastOutpatientCard />)
    openVisit('2026/10/09')
    const list = screen.getByRole('group', { name: zhTW.lastOutpatient.visitPicker })
    const mine = within(list).getByRole('button', { name: /2026\/10\/09/ })
    // 開立 5 項 in the summary is the same count the list shows.
    expect(screen.getByText(/開立 5 項/)).toBeInTheDocument()
    expect(mine).toHaveTextContent(zhTW.lastOutpatient.visitItemCount.replace('{count}', '5'))
    expect(within(list).getAllByText('2026')).toHaveLength(1)
  })

  it('folds the visit list and remembers it', () => {
    window.localStorage.removeItem('mediprisma:last-outpatient:visit-list-collapsed')
    const { unmount } = render(<LastOutpatientCard />)
    fireEvent.click(screen.getByRole('button', { name: zhTW.lastOutpatient.collapseVisits }))
    expect(screen.getByRole('button', { name: zhTW.lastOutpatient.expandVisits })).toBeInTheDocument()
    expect(window.localStorage.getItem('mediprisma:last-outpatient:visit-list-collapsed')).toBe('1')
    unmount()

    render(<LastOutpatientCard />)
    fireEvent.click(screen.getByRole('button', { name: zhTW.lastOutpatient.expandVisits }))
    expect(window.localStorage.getItem('mediprisma:last-outpatient:visit-list-collapsed')).toBe('0')
    expect(screen.queryByRole('button', { name: zhTW.lastOutpatient.expandVisits })).not.toBeInTheDocument()
  })

  it('says reports are still loading rather than that nothing was ordered', () => {
    const { useProgressiveImportStore } = jest.requireActual('@/src/application/stores/progressive-import.store')
    useProgressiveImportStore.setState({ current: { phase: 'reports-pending' } })
    mockClinicalData = { ...chart(), observations: [], diagnosticReports: [] }
    render(<LastOutpatientCard />)
    expect(screen.getByRole('status')).toHaveTextContent(zhTW.lastOutpatient.reportsPending)
    // Nor does the visit list call any visit empty yet.
    expect(screen.getByRole('group', { name: zhTW.lastOutpatient.visitPicker })).not.toHaveTextContent(zhTW.lastOutpatient.noResults)
    useProgressiveImportStore.setState({ current: null })
  })

  it('never lists the vital signs charted at a visit: they were measured there, not ordered', () => {
    const vital = (id: string, loinc: string, text: string, body: Record<string, unknown>) => ({
      ...lab(id, loinc, text, 0, '', '2026-10-20', 'h-other'),
      valueQuantity: undefined,
      category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'vital-signs' }] }],
      ...body,
    })
    mockClinicalData = {
      ...chart(),
      observations: [
        ...chart().observations,
        vital('bp', '85354-9', '血壓', { component: [
          { code: { coding: [{ system: 'http://loinc.org', code: '8480-6', display: 'Systolic blood pressure' }] }, valueQuantity: { value: 99, unit: 'mm[Hg]' } },
          { code: { coding: [{ system: 'http://loinc.org', code: '8462-4', display: 'Diastolic blood pressure' }] }, valueQuantity: { value: 63, unit: 'mm[Hg]' } },
        ] }),
        vital('bh', '8302-2', 'Body height', { valueQuantity: { value: 191.4, unit: 'cm' } }),
        vital('bw', '29463-7', 'Body weight', { valueQuantity: { value: 73.3, unit: 'kg' } }),
        vital('hr', '8867-4', 'Heart rate', { valueQuantity: { value: 79, unit: '/min' } }),
      ],
    }
    render(<LastOutpatientCard />)
    expect(shownVisit()).toHaveTextContent('2026/10/20')
    for (const shown of ['Systolic blood pressure', 'Body height', 'Body weight', 'Heart rate', '191.4', '73.3']) {
      expect(screen.queryByText(shown)).not.toBeInTheDocument()
    }
    // The visit still counts and shows only what it ordered.
    expect(rowWith('4.6')).toBeTruthy()
    expect(screen.getByText(/開立 2 項/)).toBeInTheDocument()
  })

  it('drops a vital sign a report carries among its results, keeping the report’s labs', () => {
    const vitalsCategory = [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'vital-signs' }] }]
    const data = chart()
    mockClinicalData = {
      ...data,
      diagnosticReports: [...data.diagnosticReports, {
        resourceType: 'DiagnosticReport',
        id: 'panel',
        meta: HOSPITAL_META,
        status: 'final',
        code: { text: 'Panel' },
        effectiveDateTime: '2026-10-20T09:40:00+08:00',
        encounter: { reference: 'Encounter/h-other' },
        _observations: [
          lab('na-panel', '2951-2', 'Sodium', 139, 'mmol/L', '2026-10-20', 'h-other'),
          { ...lab('bw-panel', '29463-7', 'Body weight', 73.3, 'kg', '2026-10-20', 'h-other'), category: vitalsCategory },
        ],
      }],
    }
    render(<LastOutpatientCard />)
    expect(shownVisit()).toHaveTextContent('2026/10/20')
    expect(rowWith('139')).toBeTruthy()
    expect(screen.queryByText('Body weight')).not.toBeInTheDocument()
    expect(rowWith('73.3')).toBeUndefined()
    // Potassium, the shared TSH and the panel's sodium.
    expect(screen.getByText(/開立 3 項/)).toBeInTheDocument()
  })

  it('breaks a multi-clause reference range at its own separators, not mid-token', () => {
    mockClinicalData = {
      ...chart(),
      observations: [
        ...chart().observations,
        // Fictional values; text shaped like a hospital urine ACR range.
        lab('acr', '9318-7', 'Malb/Ucre', 0.05, '', '2026-10-20', 'h-other', {
          referenceRange: [{ text: '<0.03:normal;0.03~0.3:microalbuminuria;>0.3:overt proteinuria' }],
        }),
        lab('alt', '1742-6', 'ALT', 20, 'U/L', '2026-10-20', 'h-other', {
          referenceRange: [{ text: 'M:&lt;41; F:&lt;33 U/L' }],
        }),
        lab('a1c', '4548-4', 'HbA1c', 6.1, '%', '2026-10-20', 'h-other', {
          referenceRange: [{ text: 'Healthy: 4.8~5.9% , Prediabetes: 5.7-6.4% , Diabetes: >=6.5%' }],
        }),
      ],
    }
    render(<LastOutpatientCard />)
    for (const clause of ['<0.03:normal', '0.03~0.3:microalbuminuria', '>0.3:overt proteinuria', 'Healthy: 4.8~5.9%', 'Prediabetes: 5.7-6.4%', 'Diabetes: >=6.5%', 'M:&lt;41', 'F:&lt;33 U/L']) {
      const shown = screen.getAllByText(clause)
      expect(shown.length).toBeGreaterThan(0)
      shown.forEach((el) => expect(el).toHaveClass('block'))
    }
  })

  it('lists the orders a visit wrote that have no report yet, and marks a booked examination', () => {
    const data = chart()
    data.encounters = data.encounters.map((visit: any) => visit.id === 'h-other' ? {
      ...visit,
      _awaitingOrders: [
        { id: 'o-bnp', label: 'NT-pro-BNP', appointment: false },
        { id: 'o-echo', label: 'COLOR, ECHOCARDIOGRAM', appointment: true },
      ],
    } : visit)
    mockClinicalData = data
    render(<LastOutpatientCard />)
    const section = screen.getByTestId('last-outpatient-awaiting')
    expect(section).toHaveTextContent(zhTW.lastOutpatient.awaitingTitle)
    expect(section).toHaveTextContent('2 項')
    expect(within(section).getByText('NT-pro-BNP').closest('li')).not.toHaveTextContent(zhTW.lastOutpatient.awaitingAppointment)
    expect(within(section).getByText('COLOR, ECHOCARDIOGRAM').closest('li')).toHaveTextContent(zhTW.lastOutpatient.awaitingAppointment)
    expect(section).toHaveTextContent(zhTW.lastOutpatient.awaitingNote)
    // Another visit's orders stay with that visit.
    openVisit('2026/10/09')
    expect(screen.queryByTestId('last-outpatient-awaiting')).not.toBeInTheDocument()
  })

  it('says a visit with only unreported orders is awaiting reports, not empty', () => {
    const data = chart()
    data.observations = data.observations.filter((o: any) => o.id !== 'cr-old')
    data.encounters = data.encounters.map((visit: any) => visit.id === 'h-old'
      ? { ...visit, _awaitingOrders: [{ id: 'o-cbc', label: 'CBC', appointment: false }] } : visit)
    mockClinicalData = data
    render(<LastOutpatientCard />)
    const list = screen.getByRole('group', { name: zhTW.lastOutpatient.visitPicker })
    const chip = within(list).getByRole('button', { name: /2026\/07\/10/ })
    expect(chip).toHaveTextContent('待報告 1 項')
    expect(chip).not.toHaveTextContent(zhTW.lastOutpatient.noResults)
    openVisit('2026/07/10')
    expect(screen.getByTestId('last-outpatient-awaiting')).toHaveTextContent('CBC')
    expect(screen.queryByText(zhTW.lastOutpatient.empty)).not.toBeInTheDocument()
  })

  describe('since the clinician’s own last visit', () => {
    const scopeButton = (name: string) => screen.getByRole('button', { name })

    it('opens on the clinician’s own last visit and gathers every later visit’s results', () => {
      mockOwnDoctorId = 'DOC1234A'
      render(<LastOutpatientCard />)
      expect(shownVisit()).toHaveTextContent('2026/10/09')
      expect(scopeButton(zhTW.lastOutpatient.scopeSinceAll)).toHaveAttribute('aria-pressed', 'true')
      // Own orders and the nephrologist's later ones, in one table.
      expect(rowWith('1.26')).toBeTruthy()
      expect(rowWith('4.6')).toBeTruthy()
      // The combined draw is under both visits, and listed once.
      expect(screen.queryAllByRole('row').filter((row) => row.textContent?.includes('2.2'))).toHaveLength(1)
      // With them the same-day glucose no visit is known to have ordered.
      expect(rowWith('108')).toBeTruthy()
      expect(screen.getByText(/共 7 項/)).toBeInTheDocument()
      expect(screen.getByText(/合併 2 次門診/)).toBeInTheDocument()
      const list = screen.getByRole('group', { name: zhTW.lastOutpatient.visitPicker })
      expect(within(list).getByRole('button', { name: /2026\/10\/20/ })).toHaveAttribute('data-gathered', 'true')
      expect(within(list).getByRole('button', { name: /2026\/07\/10/ })).not.toHaveAttribute('data-gathered')
    })

    it('shows an item two physicians ordered once, as its latest result with the earlier one as previous', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = chart()
      data.observations.push(lab('cr-repeat', '2160-0', 'Creatinine', 1.41, 'mg/dL', '2026-10-20', 'h-other'))
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(rowWith('1.41')?.textContent).toMatch(/1\.26/)
      expect(screen.queryAllByRole('row').filter((row) => row.textContent?.includes('Creatinine') || row.textContent?.includes('Cr'))
        .filter((row) => /1\.26/.test(row.textContent ?? '') && !/1\.41/.test(row.textContent ?? ''))).toHaveLength(0)

      // Alone, the visit shows its own result again.
      fireEvent.click(scopeButton(zhTW.lastOutpatient.scopeSingle))
      expect(rowWith('1.41')).toBeUndefined()
      expect(rowWith('1.26')?.textContent).toMatch(/1\.12/)
    })

    it('narrows to the clinician’s own orders, and a visit of another physician shows alone', () => {
      mockOwnDoctorId = 'DOC1234A'
      render(<LastOutpatientCard />)
      fireEvent.click(scopeButton(zhTW.lastOutpatient.scopeSinceOwn))
      expect(rowWith('1.26')).toBeTruthy()
      expect(rowWith('4.6')).toBeUndefined()

      openVisit('2026/10/20')
      expect(screen.queryByRole('group', { name: zhTW.lastOutpatient.scopeLabel })).not.toBeInTheDocument()
      expect(rowWith('4.6')).toBeTruthy()
      expect(rowWith('1.26')).toBeUndefined()
    })

    it('starts from an own visit that ordered nothing, and from an earlier own visit when picked', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = chart()
      data.encounters.push(encounter('h-mine-plain', HOSPITAL_META, '2026-10-15', '心臟內科', '陳怡君'))
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(shownVisit()).toHaveTextContent('2026/10/15')
      // Only what came after it: the later visit's results, not the 10/09 ones.
      expect(rowWith('4.6')).toBeTruthy()
      expect(rowWith('1.26')).toBeUndefined()

      openVisit('2026/10/09')
      expect(rowWith('1.26')).toBeTruthy()
      expect(rowWith('4.6')).toBeTruthy()
      expect(screen.getByText(/合併 3 次門診/)).toBeInTheDocument()
    })

    // A three-month draw ordered on 07/10, with an unplanned own visit on 10/15 that ordered nothing.
    const interimChart = () => {
      const data = chart()
      data.encounters.push(encounter('h-interim', HOSPITAL_META, '2026-10-15', '心臟內科', '陳怡君'))
      data.observations.push(lab('ldl-late', '13457-7', 'LDL-C', 88, 'mg/dL', '2026-11-02', 'h-old'))
      return data
    }

    it('gathers what an earlier visit ordered but was only done since the last visit, dated by when it was done', () => {
      mockOwnDoctorId = 'DOC1234A'
      mockClinicalData = interimChart()
      render(<LastOutpatientCard />)
      expect(shownVisit()).toHaveTextContent('2026/10/15')
      expect(rowWith('88')).toHaveTextContent('11/02')
      // owner 2026-12-29: the day it was done matters, not the visit that ordered it.
      expect(rowWith('88')).not.toHaveTextContent('07/10')
      // The rest of that visit's results were known before the last visit.
      expect(rowWith('1.12')).toBeUndefined()
      expect(screen.getByText(/合併 3 次門診/)).toBeInTheDocument()
      const list = screen.getByRole('group', { name: zhTW.lastOutpatient.visitPicker })
      expect(within(list).getByRole('button', { name: /2026\/07\/10/ })).toHaveAttribute('data-gathered', 'true')
      expect(within(list).getByRole('button', { name: /2026\/10\/09/ })).not.toHaveAttribute('data-gathered')

      fireEvent.click(scopeButton(zhTW.lastOutpatient.scopeSingle))
      expect(rowWith('88')).toBeUndefined()
    })

    it('gathers another physician’s earlier order under 全部 only', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = interimChart()
      data.encounters.push(encounter('h-nephro', HOSPITAL_META, '2026-08-01', '腎臟內科', '李建國'))
      data.observations.push(lab('fer-late', '2276-4', 'Ferritin', 45, 'ng/mL', '2026-11-03', 'h-nephro'))
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(rowWith('45')).toHaveTextContent('11/03')
      fireEvent.click(scopeButton(zhTW.lastOutpatient.scopeSinceOwn))
      expect(rowWith('45')).toBeUndefined()
      expect(rowWith('88')).toBeTruthy()
    })

    it('gathers an earlier order’s result done or reported on the last visit’s day, and a report issued after it', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = interimChart()
      data.observations.push(
        lab('same-day', '2571-8', 'Triglyceride', 143, 'mg/dL', '2026-10-15', 'h-old'),
        lab('known-before', '2276-4', 'Ferritin', 45, 'ng/mL', '2026-10-13', 'h-old', { issued: '2026-10-14T10:00:00+08:00' }),
        // The NHI cloud's issue day is its upload day: not when the result was known.
        lab('cloud-upload', '3084-1', 'Uric Acid', 7.7, 'mg/dL', '2026-10-12', 'h-old', { meta: CLOUD_META, issued: '2026-10-28T00:00:00+08:00' }),
      )
      data.diagnosticReports.push({
        resourceType: 'DiagnosticReport', id: 'path-1', meta: HOSPITAL_META, status: 'final', code: { text: 'Pathology' },
        conclusion: 'Tubular adenoma.', effectiveDateTime: '2026-10-12T10:00:00+08:00', issued: '2026-10-18T10:00:00+08:00',
        encounter: { reference: 'Encounter/h-old' },
      } as any)
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(rowWith('143')).toBeTruthy()
      expect(rowWith('45')).toBeUndefined()
      expect(rowWith('7.7')).toBeUndefined()
      expect(screen.getByText('Pathology')).toBeInTheDocument()
      // The 10/09 echo was read before this visit.
      expect(screen.queryByText('Echocardiography')).not.toBeInTheDocument()
    })

    it('shows a repeated item once: the earlier order’s newer result, with the older one as previous', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = interimChart()
      data.observations.push(
        lab('cr-interim', '2160-0', 'Creatinine', 1.33, 'mg/dL', '2026-10-15', 'h-interim'),
        lab('cr-late', '2160-0', 'Creatinine', 1.47, 'mg/dL', '2026-11-02', 'h-old'),
      )
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(rowWith('1.47')).toHaveTextContent('1.33')
      expect(screen.queryAllByRole('row').filter((row) => row.textContent?.includes('1.33'))).toHaveLength(1)
    })

    it('ranks a panel member without its own draw time by its report’s', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = interimChart()
      data.observations.push(lab('cr-interim', '2160-0', 'Creatinine', 1.33, 'mg/dL', '2026-10-15', 'h-interim'))
      const { encounter: _encounter, effectiveDateTime: _time, ...member } = lab('cr-panel', '2160-0', 'Creatinine', 1.47, 'mg/dL', '2026-11-02', 'h-old')
      data.diagnosticReports.push({
        resourceType: 'DiagnosticReport', id: 'panel', meta: HOSPITAL_META, status: 'final', code: { text: 'Chem' },
        effectiveDateTime: '2026-11-02T09:40:00+08:00', encounter: { reference: 'Encounter/h-old' }, _observations: [member],
      } as any)
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(rowWith('1.47')).toHaveTextContent('1.33')
      expect(screen.queryAllByRole('row').filter((row) => row.textContent?.includes('1.33'))).toHaveLength(1)
    })

    it('dates a result written in UTC by its Taiwan day, and still finds the day before’s as previous', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = interimChart()
      data.observations.push(
        lab('cr-before', '2160-0', 'Creatinine', 1.33, 'mg/dL', '2026-11-02', 'h-old'),
        lab('cr-utc', '2160-0', 'Creatinine', 1.47, 'mg/dL', '', 'h-old', { effectiveDateTime: '2026-11-02T23:00:00Z' }),
      )
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(rowWith('1.47')).toHaveTextContent('11/03')
      expect(rowWith('1.47')).toHaveTextContent('1.33')
    })

    it('dates a pathology report written in UTC by its Taiwan day', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = interimChart()
      data.diagnosticReports.push({
        resourceType: 'DiagnosticReport', id: 'path-utc', meta: HOSPITAL_META, status: 'final', code: { text: 'Pathology' },
        conclusion: 'Tubular adenoma.', effectiveDateTime: '2026-10-14T23:00:00Z', encounter: { reference: 'Encounter/h-old' },
      } as any)
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(screen.getByText('Pathology').closest('[data-date]')?.getAttribute('data-date')).toMatch(/^2026-10-15T07:00/)
    })

    it('dates and ranks a panel that has only the hospital’s issue time by that time', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = interimChart()
      data.observations.push(lab('cr-interim', '2160-0', 'Creatinine', 1.33, 'mg/dL', '2026-10-15', 'h-interim'))
      const { encounter: _encounter, effectiveDateTime: _time, ...member } = lab('cr-panel', '2160-0', 'Creatinine', 1.47, 'mg/dL', '', 'h-old')
      data.diagnosticReports.push({
        resourceType: 'DiagnosticReport', id: 'panel', meta: HOSPITAL_META, status: 'final', code: { text: 'Chem' },
        issued: '2026-11-04T09:00:00+08:00', encounter: { reference: 'Encounter/h-old' }, _observations: [member],
      } as any)
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(rowWith('1.47')).toHaveTextContent('11/04')
      expect(rowWith('1.47')).toHaveTextContent('1.33')
    })

    it('leaves today’s own visit out of "last": it is the one in progress', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = chart()
      data.encounters.push(encounter('h-today', HOSPITAL_META, '2026-11-07', '心臟內科', '陳怡君'))
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(shownVisit()).toHaveTextContent('2026/10/09')
    })

    it('names the visit of each unreported order when visits are gathered', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = chart()
      ;(data.encounters[2] as any)._awaitingOrders = [{ id: 'o1', label: 'HbA1c', appointment: false }]
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(within(screen.getByTestId('last-outpatient-awaiting')).getByText('HbA1c').closest('li')).toHaveTextContent('腎臟內科 · 10/20')
    })

    // Results HIS could not tie to a visit: no source link, or only import's same-day guess.
    const unlinked = (id: string, text: string, loinc: string, value: number, day: string, extra: Record<string, unknown> = {}) => {
      const { encounter: _encounter, ...result } = lab(id, loinc, text, value, 'mg/dL', day, 'none', extra)
      return result
    }
    const stay = (start: string, end?: string, extra: object = {}) => ({
      resourceType: 'Encounter', id: 'stay', status: 'finished', class: { code: 'IMP' }, period: { start, ...(end ? { end } : {}) }, ...extra,
    })
    const stayLine = () => within(screen.getByTestId('last-outpatient-stay')).getByRole('button', { name: new RegExp(zhTW.lastOutpatient.stayTitle) })

    it('lists a hospital result tied to no visit when it was done since the own visit, in everyone’s list only', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = interimChart()
      data.observations.push(
        unlinked('na-new', 'Sodium', '2951-2', 137.1, '2026-11-02') as any,
        unlinked('k-guess', 'Potassium', '2823-3', 4.21, '2026-10-15', { encounter: { reference: 'Encounter/h-interim' }, _encounterInferred: true }) as any,
        unlinked('alb-old', 'Albumin', '1751-7', 3.93, '2026-07-20') as any,
        { ...unlinked('tg-cloud', 'Triglyceride', '2571-8', 151.7, '2026-11-02'), meta: CLOUD_META } as any,
      )
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(rowWith('137.1')).toHaveTextContent('11/02')
      expect(rowWith('4.21')).toBeTruthy()
      expect(rowWith('3.93')).toBeUndefined()
      expect(rowWith('151.7')).toBeUndefined()
      expect(screen.queryByTestId('last-outpatient-stay')).toBeNull()

      for (const scope of [zhTW.lastOutpatient.scopeSinceOwn, zhTW.lastOutpatient.scopeSingle]) {
        fireEvent.click(screen.getByRole('button', { name: scope }))
        expect(rowWith('137.1')).toBeUndefined()
      }
    })

    it('leaves results tied to no visit out of one physician’s list', async () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = interimChart()
      data.observations.push(unlinked('na-new', 'Sodium', '2951-2', 137.1, '2026-11-02') as any)
      mockClinicalData = data
      render(<LastOutpatientCard />)
      openSelect(physicianFilter())
      fireEvent.click(await screen.findByRole('option', { name: /陳怡君/ }))
      expect(rowWith('137.1')).toBeUndefined()
    })

    it('keeps results of a stay on one closed line, with its days and how many are abnormal', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = interimChart()
      data.encounters.push(stay('2026-10-28', '2026-11-03') as any)
      data.observations.push(
        unlinked('k-1', 'Potassium', '2823-3', 6.11, '2026-10-29', { interpretation: [{ coding: [{ code: 'H' }] }] }) as any,
        unlinked('k-2', 'Potassium', '2823-3', 5.92, '2026-11-01', { interpretation: [{ coding: [{ code: 'H' }] }] }) as any,
        unlinked('na-in', 'Sodium', '2951-2', 134.4, '2026-11-03') as any,
        unlinked('na-out', 'Sodium', '2951-2', 139.8, '2026-11-05') as any,
      )
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(rowWith('139.8')).toBeTruthy()
      expect(stayLine()).toHaveAttribute('aria-expanded', 'false')
      expect(stayLine()).toHaveTextContent('10/28–11/03 · 2 項 · 異常 1')
      expect(screen.queryAllByRole('row').some((row) => row.textContent?.startsWith('Na') && row.textContent.includes('134.4') && !row.textContent.includes('139.8'))).toBe(false)

      fireEvent.click(stayLine())
      const section = within(screen.getByTestId('last-outpatient-stay'))
      // A repeated item shows its latest; the earlier one is its previous value.
      expect(section.getAllByRole('row').find((row) => row.textContent?.includes('5.92'))).toHaveTextContent('6.11')
      expect(section.getAllByRole('row').some((row) => row.textContent?.includes('134.4'))).toBe(true)
      fireEvent.click(stayLine())
      expect(section.queryByRole('table')).toBeNull()
    })

    it('does not take everything after a stay with no discharge day for inpatient results', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = interimChart()
      data.encounters.push(stay('2026-10-20') as any)
      data.observations.push(unlinked('na-new', 'Sodium', '2951-2', 137.1, '2026-11-02') as any)
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(rowWith('137.1')).toBeTruthy()
      expect(screen.queryByTestId('last-outpatient-stay')).toBeNull()
    })

    it('never lists a panel’s member twice, nor one whose panel a visit ordered', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = interimChart()
      const free = unlinked('cl-free', 'Chloride', '2075-0', 101.3, '2026-11-02')
      const linked = unlinked('ca-linked', 'Calcium', '17861-6', 9.17, '2026-11-02')
      data.observations.push(free as any, linked as any)
      data.diagnosticReports.push(
        { resourceType: 'DiagnosticReport', id: 'p-free', meta: HOSPITAL_META, status: 'final', code: { text: 'Chem' }, effectiveDateTime: '2026-11-02T09:40:00+08:00', _observations: [free] } as any,
        { resourceType: 'DiagnosticReport', id: 'p-linked', meta: HOSPITAL_META, status: 'final', code: { text: 'Chem' }, effectiveDateTime: '2026-11-02T09:40:00+08:00', encounter: { reference: 'Encounter/h-old' }, _observations: [linked] } as any,
      )
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(screen.getAllByRole('row').filter((row) => row.textContent?.includes('101.3'))).toHaveLength(1)
      expect(screen.getAllByRole('row').filter((row) => row.textContent?.includes('9.17'))).toHaveLength(1)
    })

    it('lists the rest of a panel, and its text, when a visit ordered only some of its members', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = interimChart()
      const free = unlinked('cl-free', 'Chloride', '2075-0', 101.3, '2026-11-02')
      const linked = lab('ca-linked', '17861-6', 'Calcium', 9.17, 'mg/dL', '2026-11-02', 'h-old')
      data.observations.push(free as any, linked)
      data.diagnosticReports.push({
        resourceType: 'DiagnosticReport', id: 'p-part', meta: HOSPITAL_META, status: 'final', code: { text: 'Chem' },
        conclusion: 'Specimen slightly haemolysed.', effectiveDateTime: '2026-11-02T09:40:00+08:00', _observations: [free, linked],
      } as any)
      mockClinicalData = data
      render(<LastOutpatientCard />)
      for (const value of ['101.3', '9.17']) {
        expect(screen.getAllByRole('row').filter((row) => row.textContent?.includes(value))).toHaveLength(1)
      }
      expect(screen.getByText('Chem')).toBeInTheDocument()
    })

    it('places a report dated only by its issue time in or out of the stay by that day', () => {
      mockOwnDoctorId = 'DOC1234A'
      const data = interimChart()
      data.encounters.push(stay('2026-10-28', '2026-11-03') as any)
      const report = (id: string, text: string, issued: string) => ({
        resourceType: 'DiagnosticReport', id, meta: HOSPITAL_META, status: 'final', code: { text }, conclusion: 'No growth.', issued,
      }) as any
      data.diagnosticReports.push(report('r-in', 'Blood culture', '2026-11-02T09:00:00+08:00'), report('r-out', 'Urine culture', '2026-11-05T09:00:00+08:00'))
      mockClinicalData = data
      render(<LastOutpatientCard />)
      expect(screen.getByText('Urine culture')).toBeInTheDocument()
      expect(screen.queryByText('Blood culture')).toBeNull()
      expect(stayLine()).toHaveTextContent('10/28–11/03 · 1 項')
      fireEvent.click(stayLine())
      expect(within(screen.getByTestId('last-outpatient-stay')).getByText('Blood culture')).toBeInTheDocument()
    })
  })
})
