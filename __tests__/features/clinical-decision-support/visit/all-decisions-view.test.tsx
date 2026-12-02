/**
 * The 「全部」 list (#695): a page whose map could not be built is named and
 * keeps the list from reading as complete; a decision carried in from a saved
 * record keeps its 「帶入 · 日期」 there too.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AllDecisionsView, unclipped } from '@/features/clinical-decision-support/renderers/visit/AllDecisionsView'
import { buildAllDecisions } from '@/features/clinical-decision-support/renderers/visit/all-decisions'
import { CarriedAnswerContext } from '@/features/clinical-decision-support/renderers/visit/carried-answer-context'
import { visitDecisionKey } from '@/features/clinical-decision-support/renderers/visit/visit-decisions'
import type { VisitDecisionModel } from '@/features/clinical-decision-support/types'
import { action, point } from './visit-model.fixtures'

const NOW = new Date()
const mra = point({ dp: 'DP-08', label: 'MRA', state: 'act', headline: '開始 MRA？', actions: [action('start', '開始 MRA', 'prescribed', { primary: true })] })
const hf: VisitDecisionModel = { packId: 'heart-failure', source: 'hf', stage: 'follow-up', triggers: [], headline: '', keyValues: [], asks: [], queue: ['DP-08'], points: [mra], coverage: { total: 1, included: 1 } }
const label = (packId: string) => (packId === 'heart-failure' ? '心衰竭' : '心房顫動')
const decided = { [visitDecisionKey(mra)]: { decision: 'prescribed' as const, reasons: [], recordedAt: NOW.toISOString(), packVersion: '1', actionId: 'start', actionLabel: '開始 MRA' } }

describe('AllDecisionsView', () => {
  it('names a page whose map could not be built instead of saying nothing is left', () => {
    const onOpen = jest.fn()
    const all = buildAllDecisions([{ packId: 'heart-failure', packVersion: '1', model: hf }], decided, NOW)
    render(<AllDecisionsView all={all} missing={['atrial-fibrillation']} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={onOpen} />)
    expect(screen.queryByText('今天沒有待決定的項目')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '心房顫動' }))
    expect(onOpen).toHaveBeenCalledWith('atrial-fibrillation')
  })

  it('says nothing is left only when every page was built', () => {
    const all = buildAllDecisions([{ packId: 'heart-failure', packVersion: '1', model: hf }], decided, NOW)
    render(<AllDecisionsView all={all} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} />)
    expect(screen.getByText('今天沒有待決定的項目')).toBeInTheDocument()
  })

  it('keeps a row in the group it was first shown in when an answer moves it', () => {
    const all = buildAllDecisions([{ packId: 'heart-failure', packVersion: '1', model: hf }], {}, NOW)
    const view = render(<AllDecisionsView all={all} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} />)
    expect(document.querySelector('[data-all-section="act"] [data-all-row]')).not.toBeNull()
    // The answer takes the point out of the queue; rebuilt, it would read as another group.
    const moved = { ...all, items: all.items.map((item) => ({ ...item, section: 'confirm' as const })) }
    view.rerender(<AllDecisionsView all={moved} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} />)
    expect(document.querySelector('[data-all-section="act"] [data-all-row]')).not.toBeNull()
    expect(document.querySelector('[data-all-section="confirm"]')).toBeNull()
  })

  it('marks a decision carried in from a saved record', () => {
    const all = buildAllDecisions([{ packId: 'heart-failure', packVersion: '1', model: hf }], decided, NOW)
    render(
      <CarriedAnswerContext.Provider value={(key) => (key === `decision:${visitDecisionKey(mra)}` ? '2026-11-20' : null)}>
        <AllDecisionsView all={all} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} />
      </CarriedAnswerContext.Provider>,
    )
    // A decided row is its one line until opened.
    fireEvent.click(document.querySelector<HTMLElement>('[data-all-row] > button')!)
    expect(document.querySelector('[data-carried-from="2026-11-20"]')).not.toBeNull()
  })
})

describe('unclipped', () => {
  const cad = point({ dp: 'DP-05', label: 'ACEI', state: 'act', source: 'cad', moduleIds: ['cad-acei'] })
  const modules = new Map([['cad-acei', {
    title: '有 Class 1 適應症（高血壓、CKD、心衰竭）但無 ACEI／ARB',
    evidenceTables: [{ items: [
      { label: { zh: '高血壓', en: 'Hypertension' }, direction: 'supports', value: '高血壓：I10' },
      { label: { zh: '年齡 ≥65 歲', en: 'Age ≥65' }, direction: 'supports', value: '80 歲' },
      { label: { zh: '糖尿病', en: 'Diabetes' }, direction: 'against' },
    ] }],
  }]])

  it('reads back the whole sentence the pack clipped, from the module behind the point', () => {
    expect(unclipped('有 Class 1 適應症（高血壓、CKD、心衰竭）但無 A…', cad, modules, false)).toBe('有 Class 1 適應症（高血壓、CKD、心衰竭）但無 ACEI／ARB')
    expect(unclipped('高血壓 I10、年齡…', cad, modules, false)).toBe('高血壓 I10、年齡 ≥65 歲 80 歲')
  })

  it('leaves a sentence that was not clipped, or that no module starts with, as it is', () => {
    expect(unclipped('開始 MRA？', cad, modules, false)).toBe('開始 MRA？')
    expect(unclipped('別的句子…', cad, modules, false)).toBe('別的句子…')
  })
})

describe('folded lines', () => {
  it('shows a sentence two points share once, with every page’s tag, and leaves out a point with nothing to say', () => {
    const settled = (dp: string, headline: string) => point({ dp, label: '', state: 'done', source: 'af', headline })
    const af: VisitDecisionModel = { packId: 'atrial-fibrillation', source: 'af', stage: 'follow-up', triggers: [], headline: '', keyValues: [], asks: [], queue: [],
      points: [settled('DP-02', '已確診：篩檢收起供回顧'), settled('DP-03', '已確診：篩檢收起供回顧'), settled('DP-04', '  ')], coverage: { total: 3, included: 3 } }
    const all = buildAllDecisions([{ packId: 'atrial-fibrillation', packVersion: '1', model: af }], {}, NOW)
    render(<AllDecisionsView all={all} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} />)
    const folded = document.querySelector('[data-all-folded="done"]')!
    expect(folded.querySelector('summary')).toHaveTextContent('目前不需處理 1')
    expect(folded.querySelectorAll('li')).toHaveLength(1)
    expect(folded.querySelector('li')).toHaveTextContent('已確診：篩檢收起供回顧')
  })
})

describe('rows', () => {
  // #706: 「幫我醫析CDSS全部頁面，跟門診助理一樣，都展開不要自己一個一個點」
  it('opens every decision still to take, with its controls, and folds one by its line', () => {
    const second = point({ dp: 'DP-09', label: 'SGLT2i', state: 'act', headline: '開始 SGLT2i？', actions: [action('start2', '開始 SGLT2i', 'prescribed', { primary: true })] })
    const two: VisitDecisionModel = { ...hf, queue: ['DP-08', 'DP-09'], points: [mra, second] }
    const all = buildAllDecisions([{ packId: 'heart-failure', packVersion: '1', model: two }], {}, NOW)
    render(<AllDecisionsView all={all} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} onDecide={jest.fn()} />)
    expect(screen.getByRole('button', { name: '開始 MRA' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '開始 SGLT2i' })).toBeEnabled()
    expect(screen.getByText('開始 SGLT2i？')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /DP-09/ }))
    expect(screen.queryByRole('button', { name: '開始 SGLT2i' })).toBeNull()
    expect(screen.getByRole('button', { name: '開始 MRA' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /DP-09/ }))
    expect(screen.getByRole('button', { name: '開始 SGLT2i' })).toBeInTheDocument()
  })

  it('folds a decided row to its line, which opens again to change it', () => {
    render(<AllDecisionsView all={buildAllDecisions([{ packId: 'heart-failure', packVersion: '1', model: hf }], decided, NOW)} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} onDecide={jest.fn()} onClear={jest.fn()} />)
    const line = screen.getByRole('button', { name: /DP-08/ })
    expect(line).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(line)
    expect(line).toHaveAttribute('aria-expanded', 'true')
  })

  it('lists the record’s clues under the question, each opening its record', () => {
    const clue = { label: '心電圖', date: '2026-11-20', text: 'atrial flutter with variable block', certainty: 'suspected' as const, source: { resourceType: 'DiagnosticReport', resourceId: 'ecg-1' } }
    const entry = point({ dp: 'DP-01', label: '診斷', state: 'act', source: 'af', headline: '疑似：AF 還是 AFL？', actions: [action('af', 'AF', 'reviewed', { primary: true })] })
    const af: VisitDecisionModel = { ...hf, packId: 'atrial-fibrillation', source: 'af', stage: 'suspected', queue: ['DP-01'], points: [{ ...entry, evidenceRows: [clue] }] }
    const onNavigate = jest.fn()
    render(<AllDecisionsView all={buildAllDecisions([{ packId: 'atrial-fibrillation', packVersion: '1', model: af }], {}, NOW)} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} onDecide={jest.fn()} onNavigate={onNavigate} />)
    fireEvent.click(screen.getByRole('button', { name: /atrial flutter with variable block/ }))
    expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ resourceType: 'DiagnosticReport', resourceId: 'ecg-1', evidenceQuote: clue.text }))
  })
})

describe('folded line sources', () => {
  it('leads each page’s name on a shared line to that page’s own point', () => {
    const waitHf = point({ dp: 'DP-20', label: '劑量', state: 'waiting', source: 'af', decisionId: 'af-oac-dose', headline: '等上一步' })
    const waitAf = point({ dp: 'DP-09', label: '劑量', state: 'waiting', source: 'af', decisionId: 'af-oac-dose', headline: '等上一步' })
    const model = (packId: string, points: VisitDecisionModel['points']): VisitDecisionModel => ({ ...hf, packId, queue: [], points })
    const all = buildAllDecisions([
      { packId: 'heart-failure', packVersion: '1', model: model('heart-failure', [waitHf]) },
      { packId: 'atrial-fibrillation', packVersion: '1', model: model('atrial-fibrillation', [waitAf]) },
    ], {}, NOW)
    const onJump = jest.fn()
    render(<AllDecisionsView all={all} isEnglish={false} packLabel={label} onJump={onJump} onOpen={jest.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '心房顫動' }))
    expect(onJump).toHaveBeenCalledWith('atrial-fibrillation', waitAf)
  })
})

describe('focus', () => {
  it('moves focus to the row’s line when its last decision folds it', async () => {
    let decisions = {}
    const onDecide = jest.fn()
    const view = render(<AllDecisionsView all={buildAllDecisions([{ packId: 'heart-failure', packVersion: '1', model: hf }], decisions, NOW)} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} onDecide={onDecide} />)
    const decide = screen.getByRole('button', { name: '開始 MRA' })
    decide.focus()
    fireEvent.click(decide)
    decisions = decided
    view.rerender(<AllDecisionsView all={buildAllDecisions([{ packId: 'heart-failure', packVersion: '1', model: hf }], decisions, NOW)} isEnglish={false} packLabel={label} onJump={jest.fn()} onOpen={jest.fn()} onDecide={onDecide} />)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^DP-08/ })))
    expect(document.activeElement).toHaveAttribute('aria-expanded', 'false')
    expect(document.activeElement).toHaveTextContent('開始 MRA')
  })
})
