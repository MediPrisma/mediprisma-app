/**
 * cdss#165 (owner 2026-12-02: 「要提供資料來源，不然我是user找好久證據」): a point's record clues (`evidenceRows`)
 * under 看依據 — the first few, how many in all, each opening its record in the left panel with its sentence.
 * The P3 scenario's AF page, its DP-01 given synthetic clues.
 */
import { useMemo } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { ClinicalDecisionSupportView } from '@/features/clinical-decision-support/renderers/ClinicalDecisionSupportView'
import type { VisitDecisionModel } from '@/features/clinical-decision-support/types'
import { usePhysicianDecisions } from '@/features/clinical-decision-support/stores/physician-decisions.store'
import { useResourceNavigationStore } from '@/src/application/stores/resource-navigation.store'
import { scenarioRun } from './scenario-models'

jest.mock('@/src/application/hooks/clinical-data/use-clinical-data-query.hook', () => ({
  useClinicalData: () => ({ diagnosticReports: [] }),
}))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const webStreams = require('node:stream/web')
for (const name of ['TransformStream', 'ReadableStream', 'WritableStream'] as const) {
  if (typeof (globalThis as Record<string, unknown>)[name] === 'undefined') {
    ;(globalThis as Record<string, unknown>)[name] = webStreams[name]
  }
}

const PATIENT = 'book-evidence-patient'
type Row = NonNullable<VisitDecisionModel['points'][number]['evidenceRows']>[number]
const row = (label: string, date: string, text: string, resourceType: string, resourceId: string, certainty: Row['certainty'] = 'documented'): Row =>
  ({ label, date, text, certainty, source: { resourceType, resourceId } })
const ROWS: Row[] = [
  row('心電圖', '2026-09-20', 'AF with RVR', 'DiagnosticReport', 'syn-ecg'),
  row('門診 SOAP 與醫囑', '2026-09-10', 'A: Afib, paroxysmal', 'DocumentReference', 'syn-opd-1'),
  row('門診 SOAP 與醫囑', '2026-08-01', 'Possible atrial flutter', 'DocumentReference', 'syn-opd-2', 'suspected'),
  row('Holter', '2026-07-05', 'Paroxysmal AFL episodes', 'DiagnosticReport', 'syn-holter'),
  row('出院病摘', '2026-06-01', 'Atrial fibrillation with RVR', 'DocumentReference', 'syn-dc'),
  row('門診 SOAP 與醫囑', '2026-05-01', 'Afib on apixaban', 'DocumentReference', 'syn-opd-3'),
]

function BookPage({ rows }: { rows: Row[] }) {
  const decisions = usePhysicianDecisions(PATIENT)
  const run = useMemo(() => scenarioRun('p3-new-af', { page: 'af' }), [])
  const model = { ...run.model, points: run.model.points.map((point) => (point.dp === 'DP-01' ? { ...point, evidenceRows: rows } : point)) }
  return (
    <ClinicalDecisionSupportView result={run.result} locale="zh-TW" layout="map" patientId={PATIENT} visitModel={model}
      companionResults={run.companion ? [run.companion] : undefined} profileFacts={run.profile.facts} physicianDecisions={decisions}
      onRecordDecision={() => {}} onClearDecision={() => {}} />
  )
}

const reasoningOfDp01 = () => {
  fireEvent.click(document.querySelector('[data-book-reasoning="DP-01"]')!)
  return screen.getByTestId('cdss-book-evidence-rows')
}

describe('a point\'s record clues under 看依據 (cdss#165)', () => {
  it('lists the first five, with what the record is, its date and its sentence, and says how many more', () => {
    render(<BookPage rows={ROWS} />)
    const clues = reasoningOfDp01()
    expect(clues).toHaveTextContent('紀錄中的線索（共 6 筆）')
    const items = within(clues).getAllByRole('listitem')
    expect(items).toHaveLength(5)
    expect(items[0]).toHaveTextContent('心電圖 2026-09-20：AF with RVR')
    expect(items[2]).toHaveTextContent('Possible atrial flutter（疑似）')
    expect(clues).toHaveTextContent('另 1 筆')
  })

  it('opens the record in the left panel, with the sentence to show', () => {
    render(<BookPage rows={ROWS} />)
    const clues = reasoningOfDp01()
    fireEvent.click(within(clues).getAllByTestId('cdss-book-evidence-open')[1]!)
    expect(useResourceNavigationStore.getState().pending).toMatchObject({
      resourceType: 'DocumentReference', resourceId: 'syn-opd-1', display: '門診 SOAP 與醫囑', date: '2026-09-10', evidenceQuote: 'A: Afib, paroxysmal',
    })
  })

  it('shows nothing of the kind for a point without clues', () => {
    render(<BookPage rows={[]} />)
    fireEvent.click(document.querySelector('[data-book-reasoning="DP-01"]')!)
    expect(screen.queryByTestId('cdss-book-evidence-rows')).toBeNull()
  })
})
