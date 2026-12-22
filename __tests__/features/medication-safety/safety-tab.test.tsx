/**
 * 安全 holds the clinic assistant's AI reminders and the hospital's interaction check (owner
 * 2026-12-22): either opens the tab, each keeps its own count, and an unreachable check never
 * greys out a reminder. Synthetic data only.
 */
import { act, render, renderHook, screen } from '@testing-library/react'
import MedicationSafetyFeature from '@/features/medication-safety/Feature'
import { useMedicationSafetyTabState } from '@/features/medication-safety/tab-state'
import { useInteractionCheckStore, type InteractionCheckState } from '@/features/clinical-summary/medications/hooks/useInteractionCheck'
import type { MedicationRow } from '@/features/clinical-summary/medications/types'
import { useAssistantSafetyStore, type AssistantSafetyItem } from '@/src/application/stores/assistant-safety.store'

jest.mock('@/src/application/providers/language.provider', () => ({ useLanguage: () => ({ locale: 'zh-TW' }) }))
jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({ usePatient: () => ({ patient: { id: 'p1' } }) }))
jest.mock('@mediprisma/vghtpe-ddi-check', () => ({
  ...jest.requireActual('@mediprisma/vghtpe-ddi-check'),
  attentionFindings: (review: { findings: unknown[] }) => review.findings,
}))

const reminder = (text: string, severity: AssistantSafetyItem['severity']): AssistantSafetyItem => ({ text, why: '', severity, drugs: [], evidence: [], unchecked: false })
const row = (id: string): MedicationRow => ({ id, title: id, status: 'active', isInactive: false, isChronic: false, refillCount: 1, searchHaystack: '', dataOrigin: 'hospital' })
const checked: InteractionCheckState = { status: 'ok', review: {
  findings: [{ id: 'f', tier: 'avoid', severity: 'high', rowIdsA: ['a'], rowIdsB: ['b'], action: '', mechanism: '', source: '', samePrescription: false, involvesEnded: false }],
  checkedRowIds: ['a', 'b'], uncheckedRowIds: [], localRowIds: [], endedRowIds: [], coveredUntil: {},
} }
const publish = (state: InteractionCheckState) => act(() => useInteractionCheckStore.getState().publish({ state, rows: [row('a'), row('b')], retry: () => {} }))
const remind = (patientId: string, ...items: AssistantSafetyItem[]) => act(() => useAssistantSafetyStore.getState().set(patientId, items))
const tab = () => renderHook(() => useMedicationSafetyTabState()).result.current

describe('the 安全 tab', () => {
  beforeEach(() => { publish({ status: 'off' }); act(() => useAssistantSafetyStore.getState().clear()) })

  it('is absent with neither source, and for another patient’s reminders', () => {
    expect(tab()).toEqual({ hidden: true })
    remind('someone-else', reminder('K 6.1', 'high'))
    expect(tab()).toEqual({ hidden: true })
  })

  it('opens for reminders alone, without the hospital service, and shows no interaction section', () => {
    remind('p1', reminder('K 6.1 偏高', 'high'), reminder('疫苗', 'low'))
    expect(tab()).toMatchObject({ dimmed: false, status: 'AI 提醒：高 1 項，中、低 1 項' })
    render(<MedicationSafetyFeature />)
    expect(screen.getByText('K 6.1 偏高')).toBeInTheDocument()
    expect(screen.queryByText(/交互作用/)).toBeNull()
  })

  it('counts the two apart, high reminders in red, reminders above the interactions', () => {
    remind('p1', reminder('K 6.1 偏高', 'high'))
    publish(checked)
    const state = tab()
    expect(state.status).toBe('AI 提醒：高 1 項；DDI：需注意 1 項')
    const counts = render(<>{state.suffix}</>)
    const [ai, ddi] = screen.getAllByText('1')
    expect(ai).toHaveClass('bg-red-600')
    expect(ddi).toHaveClass('bg-amber-100')
    counts.unmount()
    render(<MedicationSafetyFeature />)
    const interactions = screen.getByRole('region', { name: '藥物交互作用' })
    expect(screen.getByTestId('assistant-safety-card').compareDocumentPosition(interactions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('keeps medium and low reminders quiet', () => {
    remind('p1', reminder('eGFR 28', 'medium'))
    render(<>{tab().suffix}</>)
    expect(screen.getByText('1')).toHaveClass('bg-muted')
  })

  it('greys out for an unreachable check only when there is no reminder to read', () => {
    publish({ status: 'unreachable', reason: 'network' })
    expect(tab()).toMatchObject({ dimmed: true, status: 'DDI：未檢核，連不上院內服務' })
    remind('p1', reminder('K 6.1 偏高', 'high'))
    expect(tab()).toMatchObject({ dimmed: false, status: 'AI 提醒：高 1 項；DDI：未檢核，連不上院內服務' })
    render(<MedicationSafetyFeature />)
    expect(screen.getByText('連不上院內藥劑資料庫，交互作用未檢核')).toBeInTheDocument()
  })
})
