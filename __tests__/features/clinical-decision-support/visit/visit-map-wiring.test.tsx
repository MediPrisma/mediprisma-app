/**
 * How LiveFeature feeds the decision map: the default layout per pack, the
 * companions a pack's map reads (atrial fibrillation's result on the
 * heart-failure page), both read from the pack's own registry, the every-visit
 * answers entering the profile, and the fall-back to three sections whenever
 * there is no model. The model builder is the pack's; here it is a stand-in
 * that records what it was given.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { CARE_PACKS } from '@voho0000/personalized-care'
import LiveClinicalDecisionSupportFeature from '@/features/clinical-decision-support/LiveFeature'
import {
  GUEST_BETA_FEATURES_KEY,
  useBetaFeaturesStore,
} from '@/src/application/stores/beta-features.store'
import { useVisitAnswersStore } from '@/features/clinical-decision-support/stores/visit-answers.store'
import { usePhysicianDecisionsStore } from '@/features/clinical-decision-support/stores/physician-decisions.store'
import { useAssistantSafetyStore } from '@/src/application/stores/assistant-safety.store'
import { useEmbedViewStore } from '@/src/application/stores/embed-view.store'
import type {
  BuildVisitDecisionModelInput,
  VisitAnswers,
  VisitDecisionModel,
  VisitMapDefinition,
} from '@/features/clinical-decision-support/types'
import type { CdssPatientProfile } from '@/features/clinical-decision-support/types'

const mockBuildVisitModel = jest.fn<VisitDecisionModel | undefined, [BuildVisitDecisionModelInput]>()
const mockApplyVisitAnswers = jest.fn((profile: CdssPatientProfile, answers: VisitAnswers) => {
  void answers
  return profile
})

// The pack's map registry, as the host reads it; a test can declare another.
const mockVisitMapOf = jest.fn<VisitMapDefinition | undefined, [string]>()

jest.mock('@/features/clinical-decision-support/renderers/visit/visit-model.source', () => ({
  ...jest.requireActual('@/features/clinical-decision-support/renderers/visit/visit-model.source'),
  isVisitModelSupported: () => true,
  visitMapOf: (packId: string) => mockVisitMapOf(packId),
  hasVisitMap: (packId: string) => mockVisitMapOf(packId) !== undefined,
  buildVisitModel: (input: BuildVisitDecisionModelInput) => mockBuildVisitModel(input),
  applyVisitAnswers: (profile: CdssPatientProfile, answers: VisitAnswers) => mockApplyVisitAnswers(profile, answers),
  applyFmtIntolerance: (profile: CdssPatientProfile) => profile,
  applyPreviousVisit: (profile: CdssPatientProfile) => profile,
}))

// 「全部」 brings in each page's saved record; what it hands the carry is what is checked here.
const mockAutoCarry = jest.fn()
const mockCarryForward = jest.fn((...args: unknown[]) => { void args; return 0 })
jest.mock('@/features/clinical-decision-support/renderers/CdssStorageActions', () => ({
  ...jest.requireActual('@/features/clinical-decision-support/renderers/CdssStorageActions'),
  CdssAutoCarry: (props: unknown) => { mockAutoCarry(props); return null },
}))
jest.mock('@/features/clinical-decision-support/telemetry/cdss-carry-forward', () => ({
  ...jest.requireActual('@/features/clinical-decision-support/telemetry/cdss-carry-forward'),
  carryForwardCdss: (...args: unknown[]) => mockCarryForward(...args),
}))

jest.mock('@/features/clinical-decision-support/hooks/use-nhi-lipid-ai-assist.hook', () => ({
  useNhiLipidAiAssist: () => ({
    suggestions: {}, decisions: {}, isRunning: false, isDataReady: false, error: null,
    modelId: 'test', modelName: 'Test', run: jest.fn(async () => undefined), decide: jest.fn(),
  }),
}))

const mockUsePatient = jest.fn()
const mockUseClinicalData = jest.fn()
jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({ usePatient: () => mockUsePatient() }))
jest.mock('@/src/application/hooks/clinical-data/use-clinical-data-query.hook', () => ({ useClinicalData: () => mockUseClinicalData() }))
jest.mock('@/src/application/providers/auth.provider', () => ({
  useAuth: () => ({ user: null }),
}))

jest.mock('@/src/application/providers/language.provider', () => ({ useLanguage: () => ({ locale: 'zh-TW' }) }))

jest.mock('@/features/clinical-decision-support/renderers/ClinicalDecisionSupportView', () => ({
  ClinicalDecisionSupportView: ({
    result,
    layout,
    visitModel,
    companionResults,
    onVisitAnswer,
  }: {
    result: { packId: string }
    layout?: string
    visitModel?: { packId: string }
    companionResults?: readonly { packId: string }[]
    onVisitAnswer?: (id: string, value: string | null) => void
  }) => {
    // The handbook page reads its chrome from the context the host lends it.
    const { useContext } = jest.requireActual<typeof import('react')>('react')
    const { VisitBookChromeContext } = jest.requireActual<typeof import('@/features/clinical-decision-support/renderers/visit/visit-book-chrome')>('@/features/clinical-decision-support/renderers/visit/visit-book-chrome')
    const bookChrome = useContext(VisitBookChromeContext)
    return (
      <div
        data-testid="mock-cdss-result"
        data-pack={result.packId}
        data-layout={layout}
        data-book={bookChrome ? (bookChrome.inline ? 'inline' : 'window') : 'no'}
        data-model={visitModel?.packId ?? ''}
        data-companion={(companionResults ?? []).map((companion) => companion.packId).join(',')}
      >
        <button type="button" onClick={() => onVisitAnswer?.('dyspnoea-trend', 'worse')}>answer</button>
        {bookChrome?.onExpand ? <button type="button" onClick={bookChrome.onExpand}>expand book</button> : null}
        {bookChrome?.onCollapse ? <button type="button" onClick={bookChrome.onCollapse}>collapse book</button> : null}
        {bookChrome?.tabs ? <div data-testid="mock-book-tabs">{bookChrome.tabs}</div> : null}
      </div>
    )
  },
}))

const ICD10 = 'http://hl7.org/fhir/sid/icd-10-cm'
const PATIENT_ID = 'map-patient'

function model(packId: string): VisitDecisionModel {
  return {
    packId, stage: 'follow-up', triggers: [], headline: 'headline', keyValues: [], asks: [],
    queue: [], points: [], coverage: { total: 0, included: 0 },
  }
}

function clinicalData(codes: string[]) {
  return {
    conditions: [],
    encounters: [{
      id: 'enc-1',
      status: 'finished',
      period: { start: '2026-06-25T00:00:00+08:00' },
      reasonCode: codes.map((code) => ({ coding: [{ system: ICD10, code }] })),
    }],
    observations: [],
    medications: [],
    allergies: [],
    carePlans: [],
    procedures: [],
    immunizations: [],
    diagnosticReports: [],
    documentReferences: [],
    isLoading: false,
    isFetching: false,
    error: null,
    hasBlockingQueryIssues: false,
  }
}

function view() {
  return screen.getByTestId('mock-cdss-result')
}


/** Two decision-map pages apply, so the panel opens on 「全部」 (#695); these tests read the heart-failure page. */
function openHeartFailure() {
  fireEvent.click(screen.getByTestId('cdss-disease-switch-heart-failure-cdss'))
}

describe('decision map wiring', () => {
  beforeEach(() => {
    window.localStorage.clear()
    mockBuildVisitModel.mockReset()
    mockApplyVisitAnswers.mockClear()
    mockBuildVisitModel.mockImplementation((input) => model(input.packId))
    const { visitMapOf } = jest.requireActual<typeof import('@/features/clinical-decision-support/renderers/visit/visit-model.source')>('@/features/clinical-decision-support/renderers/visit/visit-model.source')
    mockVisitMapOf.mockReset()
    mockVisitMapOf.mockImplementation(visitMapOf)
    useVisitAnswersStore.setState({ byPatientId: {}, hydratedPatientIds: {} })
    useEmbedViewStore.setState({ cdssAllRequest: 0 })
    useBetaFeaturesStore.setState({ enabledByUser: {} })
    useBetaFeaturesStore.getState().setBetaFeaturesEnabled(GUEST_BETA_FEATURES_KEY, true)
    mockUsePatient.mockReturnValue({ patient: { id: PATIENT_ID, resourceType: 'Patient', age: 74 }, loading: false, error: null })
    mockUseClinicalData.mockReturnValue(clinicalData(['I50.22', 'I48.91', 'E78.5']))
  })

  it('opens heart failure on the decision map, with the AF result as its companion', () => {
    render(<LiveClinicalDecisionSupportFeature />)
    openHeartFailure()
    expect(view()).toHaveAttribute('data-pack', 'heart-failure-cdss')
    expect(view()).toHaveAttribute('data-layout', 'map')
    expect(view()).toHaveAttribute('data-model', 'heart-failure-cdss')
    expect(view()).toHaveAttribute('data-companion', 'atrial-fibrillation-cdss')
    const input = mockBuildVisitModel.mock.calls.at(-1)![0]
    expect(input.packId).toBe('heart-failure-cdss')
    expect(input.companions?.['atrial-fibrillation-cdss']?.packId).toBe('atrial-fibrillation-cdss')
    expect(input.locale).toBe('zh-TW')

    // The map is 決策地圖 v2, in this panel, and the only face: no layout
    // switch (owner, 2026-11-19: 「三區塊全部都拿掉，只留決策地圖」).
    expect(view()).toHaveAttribute('data-book', 'inline')
    expect(screen.queryByTestId('cdss-layout-switch')).not.toBeInTheDocument()
    // The header's 優先／需資料 counts are left out on the map: 今天要決定 says it, item by item.
    expect(screen.queryByText(/\d+ 優先$/)).toBeNull()
    expect(screen.getByTestId('cdss-hf-reset-page-defaults')).toBeInTheDocument()
  })

  it('opens on 「全部」 where two map pages apply, and records there under the key each page reads', () => {
    // HF DP-14 shows AF DP-07's question: one decision, whichever page.
    const oac = { semanticId: 'af-oac-whether', decisionId: 'af-oac-whether', block: 'treatment' as const, group: 'af', label: '抗凝', state: 'act' as const, source: 'af', moduleIds: [],
      headline: '開始抗凝？', actions: [{ id: 'start', label: '開始抗凝', decisionKind: 'prescribed' as const, primary: true }, { id: 'defer', label: '暫緩', decisionKind: 'deferred' as const }] }
    mockBuildVisitModel.mockImplementation((input) => ({
      ...model(input.packId),
      queue: [input.packId === 'heart-failure-cdss' ? 'DP-14' : 'DP-07'],
      points: [{ ...oac, dp: input.packId === 'heart-failure-cdss' ? 'DP-14' : 'DP-07' }],
    }))
    render(<LiveClinicalDecisionSupportFeature />)
    expect(screen.getByTestId('cdss-disease-switch-all')).toHaveAttribute('aria-pressed', 'true')
    const list = screen.getByTestId('cdss-all-decisions')
    // Once, naming both pages; each page's tab counts it.
    expect(within(list).getAllByText('開始抗凝？')).toHaveLength(1)
    expect(within(list).getByRole('button', { name: /^心衰竭/ })).toBeInTheDocument()
    expect(screen.getByTestId('cdss-disease-switch-heart-failure-cdss')).toHaveTextContent('1')

    fireEvent.click(within(list).getByRole('button', { name: '開始抗凝' }))
    expect(usePhysicianDecisionsStore.getState().byPatientId[PATIENT_ID]?.['visit:af-oac-whether']).toMatchObject({ actionId: 'start', dp: 'DP-14' })
    // Folded in place to its one line, saying what was chosen; opened, 改 takes it back.
    expect(within(list).queryByRole('button', { name: '開始抗凝' })).toBeNull()
    expect(within(list).getByText('今天沒有待決定的項目')).toBeInTheDocument()
    const line = within(list).getByRole('button', { name: /^DP-14/ })
    expect(line).toHaveAttribute('aria-expanded', 'false')
    expect(line).toHaveTextContent('開始抗凝')
    fireEvent.click(line)
    fireEvent.click(within(list).getByRole('button', { name: /^改 DP-14/ }))
    expect(usePhysicianDecisionsStore.getState().byPatientId[PATIENT_ID]?.['visit:af-oac-whether']).toBeUndefined()

    // Each page's record is brought in, none of them with a weight of its own: the weight comes
    // once, from the newest record of any disease, within its limit.
    const carry = mockAutoCarry.mock.calls.at(-1)![0] as {
      inputs: { packId: string }[]
      onCarryForward: (packId: string, record: unknown, choices: { inputs: boolean; decisions: boolean; weight?: boolean }) => number
      onCarryWeight?: unknown
    }
    const packIds = carry.inputs.map((item) => item.packId)
    expect(packIds).toEqual(expect.arrayContaining(['atrial-fibrillation-cdss', 'heart-failure-cdss']))
    expect(carry.onCarryWeight).toBeDefined()
    for (const packId of packIds) carry.onCarryForward(packId, {}, { inputs: true, decisions: true })
    expect(mockCarryForward.mock.calls.map((call) => [call[2], call[5]])).toEqual(packIds.map((packId) => [packId, { inputs: true, decisions: true, weight: false }]))

    // A source tag opens that page, over the whole window (#803).
    fireEvent.click(within(list).getByRole('button', { name: /^心房顫動/ }))
    expect(view()).toHaveAttribute('data-pack', 'atrial-fibrillation-cdss')
    expect(view()).toHaveAttribute('data-book', 'window')
  })

  it('changes an answer the record keeps (AF DP-01’s diagnosis) on its page, leaving no decision behind', () => {
    const diagnosis = { dp: 'DP-01', semanticId: 'af-diagnosis', block: 'status' as const, group: 'diagnosis', label: '診斷', state: 'confirm' as const, source: 'af', moduleIds: [],
      headline: 'AF 還是 AFL？', actions: [
        { id: 'af-dx-af', label: 'AF', decisionKind: 'reviewed' as const, physicianInput: { request: 'af-diagnosis' as const, optionId: 'af' } },
        { id: 'af-dx-afl', label: 'AFL', decisionKind: 'reviewed' as const, physicianInput: { request: 'af-diagnosis' as const, optionId: 'flutter' } },
      ] }
    mockBuildVisitModel.mockImplementation((input) => ({
      ...model(input.packId),
      ...(input.packId === 'atrial-fibrillation-cdss' ? { queue: ['DP-01'], points: [diagnosis] } : {}),
    }))
    render(<LiveClinicalDecisionSupportFeature />)
    const list = screen.getByTestId('cdss-all-decisions')
    fireEvent.click(within(list).getByRole('button', { name: 'AF' }))
    const key = 'visit:af:DP-01'
    expect(usePhysicianDecisionsStore.getState().byPatientId[PATIENT_ID]?.[key]).toMatchObject({ actionId: 'af-dx-af' })
    fireEvent.click(within(screen.getByTestId('cdss-all-decisions')).getByRole('button', { name: /^DP-01/ }))
    fireEvent.click(within(screen.getByTestId('cdss-all-decisions')).getByRole('button', { name: /^改 DP-01/ }))
    // The answer is changed in the AF page's table, which keeps the answer alone: no decision
    // is left behind to disagree with what is chosen there.
    expect(view()).toHaveAttribute('data-pack', 'atrial-fibrillation-cdss')
    expect(usePhysicianDecisionsStore.getState().byPatientId[PATIENT_ID]?.[key]).toBeUndefined()
  })

  it('counts the one map page’s open decisions on the switch from the start, as 「全部」 does', () => {
    const { visitMapOf } = jest.requireActual<typeof import('@/features/clinical-decision-support/renderers/visit/visit-model.source')>('@/features/clinical-decision-support/renderers/visit/visit-model.source')
    mockVisitMapOf.mockImplementation((packId) => (packId === 'heart-failure-cdss' ? { ...visitMapOf(packId)!, companions: [] } : undefined))
    const mra = { dp: 'DP-08', semanticId: 'mra', block: 'treatment' as const, group: 'fmt', label: 'MRA', state: 'act' as const, source: 'hf', moduleIds: [],
      headline: '開始 MRA？', actions: [{ id: 'start', label: '開始 MRA', decisionKind: 'prescribed' as const, primary: true }] }
    mockBuildVisitModel.mockImplementation((input) => ({ ...model(input.packId), queue: ['DP-08'], points: [mra] }))
    render(<LiveClinicalDecisionSupportFeature />)
    expect(view()).toHaveAttribute('data-pack', 'heart-failure-cdss')
    expect(screen.getByTestId('cdss-disease-switch-heart-failure-cdss')).toHaveTextContent('1')
    expect(screen.getByTestId('cdss-disease-switch-all')).toHaveTextContent('1')
    fireEvent.click(screen.getByTestId('cdss-disease-switch-all'))
    expect(screen.getByTestId('cdss-disease-switch-heart-failure-cdss')).toHaveTextContent('1')
    expect(screen.getByTestId('cdss-disease-switch-all')).toHaveTextContent('1')
  })

  it('builds each map once for 「全部」, not again on every switch between it and a page', () => {
    render(<LiveClinicalDecisionSupportFeature />)
    const afBuilds = () => mockBuildVisitModel.mock.calls.filter(([input]) => input.packId === 'atrial-fibrillation-cdss').length
    const before = afBuilds()
    expect(before).toBeGreaterThan(0)
    fireEvent.click(screen.getByTestId('cdss-disease-switch-heart-failure-cdss'))
    fireEvent.click(screen.getByTestId('cdss-disease-switch-all'))
    expect(afBuilds()).toBe(before)
  })

  it('ignores the three sections a browser chose before they were removed', () => {
    window.localStorage.setItem('cdss-layout-preference', JSON.stringify({ state: { layout: 'sections' }, version: 0 }))
    render(<LiveClinicalDecisionSupportFeature />)
    openHeartFailure()
    expect(view()).toHaveAttribute('data-layout', 'map')
    expect(view()).toHaveAttribute('data-model', 'heart-failure-cdss')
  })

  it('opens a page named on 「全部」 over the whole window at its point, and returns to 「全部」 (#803)', () => {
    const oac = { semanticId: 'af-oac-whether', decisionId: 'af-oac-whether', block: 'treatment' as const, group: 'af', label: '抗凝', state: 'act' as const, source: 'af', moduleIds: [],
      headline: '開始抗凝？', actions: [{ id: 'start', label: '開始抗凝', decisionKind: 'prescribed' as const, primary: true }] }
    mockBuildVisitModel.mockImplementation((input) => ({
      ...model(input.packId),
      queue: [input.packId === 'heart-failure-cdss' ? 'DP-14' : 'DP-07'],
      points: [{ ...oac, dp: input.packId === 'heart-failure-cdss' ? 'DP-14' : 'DP-07' }],
    }))
    render(<LiveClinicalDecisionSupportFeature />)
    const list = () => screen.getByTestId('cdss-all-decisions')
    // The line itself still opens and folds in place.
    const line = within(list()).getByRole('button', { name: /^DP-14/ })
    fireEvent.click(line)
    expect(line).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(line)
    expect(screen.getByTestId('cdss-all-decisions')).toBeInTheDocument()

    // The page's name in the open row: that page, over the whole window, at the point.
    const scrolled: string[] = []
    const scrollIntoView = jest.fn(function (this: HTMLElement) { scrolled.push(this.id) })
    Element.prototype.scrollIntoView = scrollIntoView
    const anchor = document.createElement('span')
    anchor.id = 'cdss-book-af-DP-07'
    document.body.appendChild(anchor)
    jest.useFakeTimers()
    fireEvent.click(within(list()).getByRole('button', { name: /^心房顫動/ }))
    expect(view()).toHaveAttribute('data-pack', 'atrial-fibrillation-cdss')
    expect(view()).toHaveAttribute('data-book', 'window')
    act(() => { jest.runOnlyPendingTimers() })
    jest.useRealTimers()
    anchor.remove()
    expect(scrolled).toContain('cdss-book-af-DP-07')

    // 「全部」 is among its tabs; the window's 回到面板 goes back to the panel's 「全部」.
    expect(within(screen.getByTestId('mock-book-tabs')).getByTestId('cdss-disease-switch-all')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByRole('button', { name: 'collapse book' }))
    expect(screen.getByTestId('cdss-all-decisions')).toBeInTheDocument()
    expect(screen.getByTestId('cdss-disease-switch-all')).toHaveAttribute('aria-pressed', 'true')

    // A tab in the window keeps the window; its 「全部」 tab is the panel's 「全部」.
    fireEvent.click(within(list()).getByRole('button', { name: /^心衰竭/ }))
    expect(view()).toHaveAttribute('data-book', 'window')
    fireEvent.click(within(screen.getByTestId('mock-book-tabs')).getByTestId('cdss-disease-switch-atrial-fibrillation-cdss'))
    expect(view()).toHaveAttribute('data-pack', 'atrial-fibrillation-cdss')
    expect(view()).toHaveAttribute('data-book', 'window')
    fireEvent.click(within(screen.getByTestId('mock-book-tabs')).getByTestId('cdss-disease-switch-all'))
    expect(screen.getByTestId('cdss-all-decisions')).toBeInTheDocument()

    // A tab chosen in the panel opens its page in the panel, as before.
    fireEvent.click(screen.getByTestId('cdss-disease-switch-heart-failure-cdss'))
    expect(view()).toHaveAttribute('data-book', 'inline')
    // Opened from the page's own 全螢幕, 回到面板 stays on that page.
    fireEvent.click(screen.getByRole('button', { name: 'expand book' }))
    fireEvent.click(screen.getByRole('button', { name: 'collapse book' }))
    expect(view()).toHaveAttribute('data-pack', 'heart-failure-cdss')
    expect(view()).toHaveAttribute('data-book', 'inline')
  })

  it('shows the clinic assistant’s AI reminders on 「全部」 for their own patient only, and not over the whole window (#804)', () => {
    const reminder = { text: 'K 6.1 偏高', why: '', severity: 'high' as const, drugs: [], evidence: [], unchecked: false }
    useAssistantSafetyStore.getState().set('another-patient', [reminder])
    const view = render(<LiveClinicalDecisionSupportFeature />)
    expect(screen.getByTestId('cdss-all-decisions')).toBeInTheDocument()
    expect(screen.queryByTestId('cdss-all-ai-safety')).toBeNull()
    view.unmount()
    useAssistantSafetyStore.getState().set(PATIENT_ID, [reminder])
    render(<LiveClinicalDecisionSupportFeature />)
    expect(within(screen.getByTestId('cdss-all-ai-safety')).getByText('K 6.1 偏高')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('cdss-disease-switch-heart-failure-cdss'))
    fireEvent.click(screen.getByRole('button', { name: 'expand book' }))
    expect(screen.queryByTestId('cdss-all-ai-safety')).toBeNull()
    useAssistantSafetyStore.getState().clear()
  })

  it('opens 「全部」 when the framing page asks for CDSS, from a page and from over the whole window (#819)', () => {
    const reminder = { text: 'K 6.1 偏高', why: '', severity: 'high' as const, drugs: [], evidence: [], unchecked: false }
    useAssistantSafetyStore.getState().set(PATIENT_ID, [reminder])
    render(<LiveClinicalDecisionSupportFeature />)
    openHeartFailure()
    fireEvent.click(screen.getByRole('button', { name: 'expand book' }))
    expect(view()).toHaveAttribute('data-book', 'window')
    act(() => { useEmbedViewStore.getState().requestCdssAll() })
    expect(screen.getByTestId('cdss-disease-switch-all')).toHaveAttribute('aria-pressed', 'true')
    expect(within(screen.getByTestId('cdss-all-ai-safety')).getByText('K 6.1 偏高')).toBeInTheDocument()
    // A page chosen afterwards stays chosen until the page asks again.
    openHeartFailure()
    expect(view()).toHaveAttribute('data-pack', 'heart-failure-cdss')
    act(() => { useEmbedViewStore.getState().requestCdssAll() })
    expect(screen.getByTestId('cdss-all-decisions')).toBeInTheDocument()
    useAssistantSafetyStore.getState().clear()
  })

  it('opens 「全部」 on a request made before the panel was drawn, also where one map page applies (#819)', () => {
    const { visitMapOf } = jest.requireActual<typeof import('@/features/clinical-decision-support/renderers/visit/visit-model.source')>('@/features/clinical-decision-support/renderers/visit/visit-model.source')
    mockVisitMapOf.mockImplementation((packId) => (packId === 'heart-failure-cdss' ? { ...visitMapOf(packId)!, companions: [] } : undefined))
    act(() => { useEmbedViewStore.getState().requestCdssAll() })
    render(<LiveClinicalDecisionSupportFeature />)
    expect(screen.getByTestId('cdss-disease-switch-all')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('cdss-all-decisions')).toBeInTheDocument()
  })

  it('opens a page 「全部」 names as not built in the panel, where its only face is', () => {
    mockBuildVisitModel.mockImplementation((input) => (input.packId === 'atrial-fibrillation-cdss' ? undefined : model(input.packId)))
    render(<LiveClinicalDecisionSupportFeature />)
    fireEvent.click(within(screen.getByTestId('cdss-all-decisions')).getByRole('button', { name: /^心房顫動/ }))
    expect(view()).toHaveAttribute('data-pack', 'atrial-fibrillation-cdss')
    expect(view()).toHaveAttribute('data-layout', 'sections')
    // Back to 「全部」 by its tab, as from any page in the panel.
    fireEvent.click(screen.getByTestId('cdss-disease-switch-all'))
    expect(screen.getByTestId('cdss-all-decisions')).toBeInTheDocument()
  })

  it('opens 決策地圖 v2 over the whole window from the panel, and returns to the panel', () => {
    render(<LiveClinicalDecisionSupportFeature />)
    openHeartFailure()
    expect(view()).toHaveAttribute('data-book', 'inline')
    fireEvent.click(screen.getByRole('button', { name: 'expand book' }))
    expect(view()).toHaveAttribute('data-book', 'window')
    fireEvent.click(screen.getByRole('button', { name: 'collapse book' }))
    expect(view()).toHaveAttribute('data-book', 'inline')
  })

  it('falls back to three sections, with no switch, only when the model cannot be built', () => {
    mockBuildVisitModel.mockReturnValue(undefined)
    render(<LiveClinicalDecisionSupportFeature />)
    expect(view()).toHaveAttribute('data-layout', 'sections')
    expect(view()).toHaveAttribute('data-book', 'no')
    expect(screen.queryByTestId('cdss-layout-switch')).not.toBeInTheDocument()
  })

  it('leaves heart failure standing when the AF companion cannot be built', () => {
    const afPack = CARE_PACKS.find((pack) => pack.id === 'atrial-fibrillation-cdss')!
    const build = jest.spyOn(afPack, 'build').mockImplementation(() => { throw new Error('AF broke') })
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      render(<LiveClinicalDecisionSupportFeature />)
      openHeartFailure()
      expect(view()).toHaveAttribute('data-layout', 'map')
      expect(view()).toHaveAttribute('data-companion', '')
      expect(mockBuildVisitModel.mock.calls.at(-1)![0].companions).toEqual({})
    } finally {
      build.mockRestore()
      error.mockRestore()
    }
  })

  it('builds no companion when the AF pathway is not visible in this browser', () => {
    // Atrial fibrillation ships unreleased; without Beta it is not listed.
    useBetaFeaturesStore.setState({ enabledByUser: {} })
    render(<LiveClinicalDecisionSupportFeature />)
    expect(screen.queryByTestId('cdss-disease-switch-atrial-fibrillation-cdss')).not.toBeInTheDocument()
    expect(view()).toHaveAttribute('data-layout', 'map')
    expect(view()).toHaveAttribute('data-companion', '')
  })

  it('opens atrial fibrillation on its map, with no switch to three sections', () => {
    render(<LiveClinicalDecisionSupportFeature />)
    fireEvent.click(screen.getByTestId('cdss-disease-switch-atrial-fibrillation-cdss'))
    expect(view()).toHaveAttribute('data-pack', 'atrial-fibrillation-cdss')
    expect(view()).toHaveAttribute('data-layout', 'map')
    expect(view()).toHaveAttribute('data-companion', '')
    expect(screen.queryByTestId('cdss-layout-switch')).not.toBeInTheDocument()
  })

  it('opens dyslipidemia on NHI Table 1 only', () => {
    render(<LiveClinicalDecisionSupportFeature />)
    fireEvent.click(screen.getByTestId('cdss-disease-switch-hyperlipidemia-cdss'))
    expect(view()).toHaveAttribute('data-layout', 'nhi')
    expect(screen.queryByTestId('cdss-layout-switch')).not.toBeInTheDocument()
  })

  // Which pages have a map, and which results a map reads beside the page's
  // own, are the pack's to declare: the host lists no pack ids for either.
  it('follows the pack’s registry for which pages have a map and what each map reads', () => {
    const { visitMapOf } = jest.requireActual<typeof import('@/features/clinical-decision-support/renderers/visit/visit-model.source')>('@/features/clinical-decision-support/renderers/visit/visit-model.source')
    const hf = visitMapOf('heart-failure-cdss')!
    const af = visitMapOf('atrial-fibrillation-cdss')!
    // Say AF's map read heart failure's result, and heart failure's read none.
    mockVisitMapOf.mockImplementation((packId) => packId === hf.packId
      ? { ...hf, companions: [] }
      : packId === af.packId ? { ...af, companions: [hf.packId] } : undefined)
    render(<LiveClinicalDecisionSupportFeature />)
    openHeartFailure()
    expect(view()).toHaveAttribute('data-layout', 'map')
    expect(view()).toHaveAttribute('data-companion', '')
    expect(mockBuildVisitModel.mock.calls.at(-1)![0].companions).toEqual({})
    fireEvent.click(screen.getByTestId('cdss-disease-switch-atrial-fibrillation-cdss'))
    expect(view()).toHaveAttribute('data-layout', 'map')
    expect(view()).toHaveAttribute('data-companion', 'heart-failure-cdss')
    expect(mockBuildVisitModel.mock.calls.at(-1)![0].companions?.['heart-failure-cdss']?.packId).toBe('heart-failure-cdss')
  })

  it('opens a pack whose map the registry no longer declares on three sections, and offers no map', () => {
    const { visitMapOf } = jest.requireActual<typeof import('@/features/clinical-decision-support/renderers/visit/visit-model.source')>('@/features/clinical-decision-support/renderers/visit/visit-model.source')
    mockVisitMapOf.mockImplementation((packId) => (packId === 'atrial-fibrillation-cdss' ? undefined : visitMapOf(packId)))
    render(<LiveClinicalDecisionSupportFeature />)
    openHeartFailure()
    // Heart failure reads AF's result only through its map, which is still declared.
    expect(view()).toHaveAttribute('data-companion', 'atrial-fibrillation-cdss')
    fireEvent.click(screen.getByTestId('cdss-disease-switch-atrial-fibrillation-cdss'))
    expect(view()).toHaveAttribute('data-layout', 'sections')
    expect(view()).toHaveAttribute('data-model', '')
    expect(screen.queryByTestId('cdss-layout-switch')).not.toBeInTheDocument()
  })

  it('carries an every-visit answer into the profile through the pack, and resets it with the page', () => {
    render(<LiveClinicalDecisionSupportFeature />)
    openHeartFailure()
    fireEvent.click(screen.getByRole('button', { name: 'answer' }))
    expect(useVisitAnswersStore.getState().byPatientId[PATIENT_ID]?.['dyspnoea-trend']?.value).toBe('worse')
    expect(mockApplyVisitAnswers.mock.calls.at(-1)![1]).toEqual({ 'dyspnoea-trend': 'worse' })

    fireEvent.click(screen.getByTestId('cdss-hf-reset-page-defaults'))
    expect(useVisitAnswersStore.getState().byPatientId[PATIENT_ID]).toEqual({})
    expect(mockApplyVisitAnswers.mock.calls.at(-1)![1]).toEqual({})
  })
})
