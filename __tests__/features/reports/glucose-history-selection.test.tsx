import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ObservationLongitudinalAction } from '@/features/clinical-summary/reports/components/ObservationLongitudinalAction'
import { ReportRow } from '@/features/clinical-summary/reports/components/ReportRow'
import { CumulativeLabReport } from '@/features/clinical-summary/reports/components/CumulativeLabReport'
import type { Row } from '@/features/clinical-summary/reports/types'
import { LanguageProvider } from '@/src/application/providers/language.provider'
import { AudienceProvider } from '@/src/application/providers/audience.provider'
import { RightDetailProvider, useRightDetail } from '@/src/application/providers/right-detail.provider'

jest.mock('@/features/report-interpretation', () => ({
  ReportInterpretationButton: () => null,
  ReportInterpretationLauncher: () => null,
  ReportInterpretationPanel: () => null,
}))
jest.mock('@/src/application/hooks/clinical-data/use-clinical-data-query.hook', () => ({
  useClinicalData: () => ({ observations: mockObservations }),
}))

// Synthetic same-day results from cloud history, cloud detail and a hospital.
// The hospital's GLU is a third, distinct analyte.
const mockObservations = ['2026-04-01', '2026-05-01'].flatMap((date, index) =>
  [
    ['HbA1c', '4548-4', '09006C', 6.1 + index, '%'],
    ['Glucose AC', '1558-6', '09005C', 102 + index, 'mg/dL'],
    ['GLU', '2345-7', '', 125 + index, 'mg/dL'],
  ].map(([text, loinc, order, value, unit]) => ({
    resourceType: 'Observation', status: 'final', id: 'obs-' + loinc + '-' + index, effectiveDateTime: date,
    category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }],
    code: {
      text: index && order === '09005C' ? '血液及體液葡萄糖-空腹 ;(Glucose-Ante Cibum, AC)' : String(text),
      coding: [
        { system: 'http://loinc.org', code: String(loinc) },
        ...(order ? [{ system: 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medical-service-payment-tw', code: String(order) }] : []),
        ...(!order ? [{ system: 'urn:oid:his.lab.code', code: 'GLU' }]
          : index ? [] : [{
            system: 'https://cloud-wildcatch.invalid/fhir/CodeSystem/medcloud-historical-lab-item',
            code: order === '09006C' ? 'HbA1c' : 'AC',
          }]),
      ],
    },
    valueQuantity: { value: Number(value), unit: String(unit) },
  })),
)

function Pane() {
  const { detail } = useRightDetail()
  return <aside data-testid="glucose-detail">{detail?.title}{detail?.node}</aside>
}

it.each(['single', 'cumulative'])('selects only the requested analyte when switching %s trends', async mode => {
  const latest = mockObservations.slice(3)
  const { container } = render(
    <LanguageProvider><AudienceProvider><RightDetailProvider>
      {mode === 'cumulative'
        ? <CumulativeLabReport observations={mockObservations} activeCategoryId="glucose" />
        : latest.map(obs => {
          const row: Row = {
            id: 'report-' + obs.id, title: obs.code.text, group: 'lab',
            effectiveDate: obs.effectiveDateTime, meta: 'Laboratory', obs: [obs],
          }
          return <div key={obs.id} data-testid={obs.id}><ReportRow row={row} defaultOpen={[]} /></div>
        })}
      <Pane />
    </RightDetailProvider></AudienceProvider></LanguageProvider>,
  )
  const pane = screen.getByTestId('glucose-detail')
  for (const [index, key, expected, unit] of [
    [1, 'GLUCOSE-AC', ['103', '102'], 'mg/dL'],
    [0, 'HBA1C', ['7.1', '6.1'], '%'],
    [2, 'GLUCOSE', ['126', '125'], 'mg/dL'],
    [0, 'HBA1C', ['7.1', '6.1'], '%'],
  ] as const) {
    const button = mode === 'cumulative'
      ? container.querySelector('[data-lab-test-key="' + key + '"] button')
      : within(screen.getByTestId(latest[index].id)).getByRole('button', { name: '查看趨勢' })
    expect(button).toBeTruthy()
    fireEvent.click(button!)
    await waitFor(() => {
      const results = Array.from(pane.querySelectorAll('tbody tr'), tr => tr.children[1]?.textContent?.trim())
      expect(results).toEqual(expected.map(value => value + ' ' + unit))
    })
  }
})

it('keeps only the selected analyte highlighted and drops a different trend on search or fullscreen selection', async () => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: jest.fn() })
  const obs = mockObservations[4]
  const row: Row = {
    id: 'fasting', title: obs.code.text, group: 'lab',
    effectiveDate: obs.effectiveDateTime, meta: 'Laboratory', obs: [obs],
  }
  const report = (fullHeight: boolean) => (
    <LanguageProvider><AudienceProvider><RightDetailProvider>
      <div data-testid="single-fasting"><ReportRow row={row} defaultOpen={[]} /></div>
      <CumulativeLabReport observations={mockObservations} activeCategoryId="glucose" fullHeight={fullHeight} />
      <Pane />
    </RightDetailProvider></AudienceProvider></LanguageProvider>
  )
  const { container, rerender } = render(report(false))
  const pane = screen.getByTestId('glucose-detail')
  const header = (key: string) => container.querySelector('th[data-lab-test-key="' + key + '"]')!
  const open = (key: string) => fireEvent.click(header(key).querySelector('button')!)
  const searchA1c = async () => {
    fireEvent.change(screen.getByRole('combobox', { name: '搜尋檢驗項目' }), { target: { value: 'HbA1c' } })
    const option = await screen.findByRole('option', { name: /HbA1c/i })
    fireEvent.click(within(option).getByRole('button'))
  }
  await searchA1c()
  expect(pane.textContent).toBe('')
  fireEvent.click(within(screen.getByTestId('single-fasting')).getByRole('button', { name: '查看趨勢' }))
  await within(pane).findAllByText('103 mg/dL')
  await searchA1c()
  expect(pane.textContent).toBe('')
  open('GLUCOSE-AC')
  await within(pane).findAllByText('103 mg/dL')
  expect(header('HBA1C').classList.contains('border-b-primary')).toBe(false)
  await searchA1c()
  expect(pane.textContent).toBe('')
  expect(header('HBA1C').classList.contains('border-b-primary')).toBe(true)
  open('HBA1C')
  await searchA1c()
  await within(pane).findAllByText('7.1 %')
  open('GLUCOSE-AC')
  await within(pane).findAllByText('103 mg/dL')
  rerender(report(true))
  open('HBA1C')
  expect(pane.textContent).toBe('')
  expect(await screen.findByRole('dialog')).toBeTruthy()
})

it.each(['report-longitudinal:culture:text', 'observation-longitudinal:text', 'report-source-history-1'])(
  'preserves text history %s across search and fullscreen trends',
  async sourceId => {
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: jest.fn() })
    const { container } = render(
      <LanguageProvider><AudienceProvider><RightDetailProvider>
        <ObservationLongitudinalAction
          observation={{ resourceType: 'Observation', status: 'final', id: 'text', code: { text: 'Culture' }, valueString: 'No growth' }}
          title="Culture" sourceId={sourceId}
        />
        <CumulativeLabReport observations={mockObservations} activeCategoryId="glucose" fullHeight />
        <Pane />
      </RightDetailProvider></AudienceProvider></LanguageProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: '查看歷史紀錄' }))
    const pane = screen.getByTestId('glucose-detail')
    expect(pane.textContent).toContain('Culture')
    fireEvent.change(screen.getByRole('combobox', { name: '搜尋檢驗項目' }), { target: { value: 'HbA1c' } })
    const option = await screen.findByRole('option', { name: /HbA1c/i })
    fireEvent.click(within(option).getByRole('button'))
    expect(pane.textContent).toContain('Culture')
    fireEvent.click(container.querySelector('th[data-lab-test-key="HBA1C"] button')!)
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(pane.textContent).toContain('Culture')
  },
)
