/**
 * The clinic assistant's AI reminders on 「全部」 (#804): their own section, high severity shown,
 * medium and low behind one line, 依據 from the imported record or as given, not counted as open.
 * Synthetic data only.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { AllDecisionsView } from '@/features/clinical-decision-support/renderers/visit/AllDecisionsView'
import { buildAllDecisions } from '@/features/clinical-decision-support/renderers/visit/all-decisions'
import type { VisitDecisionModel } from '@/features/clinical-decision-support/types'
import type { AssistantSafetyItem } from '@/src/application/stores/assistant-safety.store'
import { action, point } from './visit-model.fixtures'

const NOW = new Date()
const mra = point({ dp: 'DP-08', label: 'MRA', state: 'act', headline: '開始 MRA？', actions: [action('start', '開始 MRA', 'prescribed', { primary: true })] })
const hf: VisitDecisionModel = { packId: 'heart-failure', source: 'hf', stage: 'follow-up', triggers: [], headline: '', keyValues: [], asks: [], queue: ['DP-08'], points: [mra], coverage: { total: 1, included: 1 } }
const all = buildAllDecisions([{ packId: 'heart-failure', packVersion: '1', model: hf }], {}, NOW)
const label = () => '心衰竭'

const items: AssistantSafetyItem[] = [
  { text: 'K 6.1 偏高，仍在用 spironolactone', why: '09-20 K 6.1 mmol/L；本次草稿續開 spironolactone。', severity: 'high', drugs: ['spironolactone'],
    evidence: [
      { text: 'K 6.1 (2026-09-20)', source: 'Observation/obs-k', record: { resourceType: 'Observation', resourceId: 'obs-k', label: 'Potassium 6.1 mmol/L', date: '2026-09-20' } },
      { text: '本次草稿：spironolactone 25 mg', source: 'MedicationRequest/missing' },
    ], unchecked: false },
  { text: 'eGFR 28，metformin 劑量需確認', why: 'eGFR 28。', severity: 'medium', drugs: ['metformin'], evidence: [], unchecked: true },
  { text: '流感疫苗紀錄無', why: '', severity: 'low', drugs: [], evidence: [], unchecked: false },
]

describe('AllDecisionsView: AI reminders from the clinic assistant', () => {
  it('shows high severity at the top, says where they come from, and leaves the open count alone', () => {
    render(<AllDecisionsView all={all} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} assistantSafety={items} />)
    const section = screen.getByTestId('cdss-all-ai-safety')
    expect(within(section).getByText('來自門診助理，不是規則包')).toBeInTheDocument()
    expect(within(section).getByText('K 6.1 偏高，仍在用 spironolactone')).toBeInTheDocument()
    expect(within(section).getByText('09-20 K 6.1 mmol/L；本次草稿續開 spironolactone。')).toBeInTheDocument()
    expect(within(section).queryByText('eGFR 28，metformin 劑量需確認')).toBeNull()
    // The packs' own count: one point open, the reminders are not counted.
    expect(screen.getByText('1 待處理')).toBeInTheDocument()
    // Above every pack's line.
    expect(section.compareDocumentPosition(document.querySelector('[data-all-section]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('opens medium and low on the clinician’s click, with 依據未核對 where the grounds did not check out', () => {
    render(<AllDecisionsView all={all} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} assistantSafety={items} />)
    const others = screen.getByTestId('cdss-all-ai-others')
    expect(others).toHaveTextContent('中、低嚴重度 2')
    expect(others).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(others)
    expect(screen.getByText('eGFR 28，metformin 劑量需確認')).toBeInTheDocument()
    expect(screen.getByText('流感疫苗紀錄無')).toBeInTheDocument()
    expect(screen.getAllByText('依據未核對')).toHaveLength(1)
  })

  it('opens 依據 to the imported record’s resource, and to the assistant’s line where the record has none', () => {
    const onNavigate = jest.fn()
    render(<AllDecisionsView all={all} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} onNavigate={onNavigate} assistantSafety={items} />)
    fireEvent.click(screen.getByRole('button', { name: /^依據/ }))
    fireEvent.click(screen.getByRole('button', { name: /Potassium 6\.1 mmol\/L/ }))
    expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ resourceType: 'Observation', resourceId: 'obs-k' }))
    expect(screen.getByText('本次草稿：spironolactone 25 mg')).toHaveAttribute('data-ai-ground', 'as-given')
  })

  it('draws nothing of the section without reminders, as before', () => {
    render(<AllDecisionsView all={all} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} />)
    expect(screen.queryByTestId('cdss-all-ai-safety')).toBeNull()
  })

  it('shows only the line to open when there is nothing of high severity', () => {
    render(<AllDecisionsView all={all} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} assistantSafety={items.slice(1)} />)
    expect(screen.getByTestId('cdss-all-ai-others')).toHaveTextContent('中、低嚴重度 2')
    expect(screen.queryByText('eGFR 28，metformin 劑量需確認')).toBeNull()
  })
})
