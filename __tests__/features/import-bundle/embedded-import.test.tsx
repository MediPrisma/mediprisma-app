/**
 * Embedded import (features/import-bundle/services/embedded-import.ts and
 * hooks/useEmbeddedImport.ts): MediPrisma framed by the 門診 AI 助理 takes the
 * patient's Bundle only from an allowlisted parent and answers with the
 * Patient it now shows. Synthetic data only.
 */
import { renderHook, act } from '@testing-library/react'

const importFile = jest.fn()
const load = jest.fn()
jest.mock('@/features/import-bundle/hooks/useImportBundle', () => ({
  useImportBundle: () => ({ importFile, loadedPatientIds: () => load() }),
}))
const signIn = jest.fn()
const lend = jest.fn()
jest.mock('@/src/application/providers/auth.provider', () => ({
  useAuth: () => ({ signInAsEmbeddingAccount: (uid: string, token: string) => signIn(uid, token), lendSignIn: () => lend() }),
}))

const revealTab = jest.fn()
const revealRecord = jest.fn()
jest.mock('@/src/application/providers/right-panel.provider', () => ({
  useRightPanel: () => ({ revealTab: (...args: unknown[]) => revealTab(...args), revealRecord: () => revealRecord(), summaryView: 'standard' }),
}))
let audience: 'medical' | 'patient' = 'medical'
const setAudience = jest.fn()
jest.mock('@/src/application/providers/audience.provider', () => ({
  useAudience: () => ({ audience, setAudience: (next: 'medical' | 'patient') => setAudience(next) }),
}))
let betaFeaturesEnabled = false
jest.mock('@/src/application/hooks/use-beta-features.hook', () => ({
  useBetaFeatures: () => ({ enabled: betaFeaturesEnabled }),
}))
jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({
  usePatient: () => ({ patient: { id: 'sim-v01' } }),
}))

import { isAllowedEmbedParent, isEmbedImportMessage, isEmbedNavigateMessage, patientIdsOf, shownView, visiblePanel } from '@/features/import-bundle/services/embedded-import'
import { useEmbeddedImport } from '@/features/import-bundle/hooks/useEmbeddedImport'
import { useEmbedViewStore } from '@/src/application/stores/embed-view.store'
import { useAssistantSafetyItems, useAssistantSafetyStore } from '@/src/application/stores/assistant-safety.store'
import { notifyBundleChanged } from '@/src/shared/utils/reset-on-bundle-change'

const ASSISTANT = 'https://opd-ai-agent.mediprisma.tw'
const bundle = (id: string) => ({ resourceType: 'Bundle', type: 'collection', entry: [{ resource: { resourceType: 'Patient', id } }] })
const message = (requestId = 'r1') => ({
  source: 'mediprisma-ai-assistant', type: 'mediprisma:embed-import', version: 1, requestId, bundle: JSON.stringify(bundle('sim-v01')),
})

describe('embedded import: who may hand a record', () => {
  it('accepts the assistant, and a local page only while MediPrisma itself runs locally', () => {
    expect(isAllowedEmbedParent(ASSISTANT, 'https://mediprisma.tw')).toBe(true)
    expect(isAllowedEmbedParent('http://localhost:5201', 'https://mediprisma.tw')).toBe(false)
    expect(isAllowedEmbedParent('http://localhost:5201', 'http://localhost:3001')).toBe(true)
    expect(isAllowedEmbedParent('https://opd-ai-agent.mediprisma.tw.evil.example', 'https://mediprisma.tw')).toBe(false)
    expect(isAllowedEmbedParent('https://mediprisma.tw', 'https://mediprisma.tw')).toBe(false)
  })

  it('reads only a well-formed message', () => {
    expect(isEmbedImportMessage(message())).toBe(true)
    expect(isEmbedImportMessage({ ...message(), version: 2 })).toBe(false)
    expect(isEmbedImportMessage({ ...message(), bundle: '' })).toBe(false)
    expect(isEmbedImportMessage(null)).toBe(false)
  })

  it('names the Patient ids of a Bundle', () => {
    expect(patientIdsOf(bundle('sim-v01'))).toEqual(['sim-v01'])
    expect(patientIdsOf(null)).toEqual([])
  })
})

describe('useEmbeddedImport', () => {
  const parent = { postMessage: jest.fn() }
  const original = Object.getOwnPropertyDescriptor(window, 'parent')!

  beforeEach(() => {
    importFile.mockReset().mockResolvedValue(undefined)
    signIn.mockReset().mockResolvedValue(undefined)
    revealTab.mockReset()
    setAudience.mockReset()
    revealRecord.mockReset()
    load.mockReset().mockResolvedValue(['sim-v01'])
    parent.postMessage.mockReset()
    audience = 'medical'
    betaFeaturesEnabled = false
    useEmbedViewStore.setState({ compact: false, framed: false, leftRequest: null, leftTab: null, listedLeftTabs: [], rightTab: null, listedRightTabs: [], panel: 'left', detailOpen: false, cdssAllRequest: 0 })
    Object.defineProperty(window, 'parent', { configurable: true, value: parent })
  })
  afterEach(() => Object.defineProperty(window, 'parent', original))

  const send = async (data: unknown, origin: string, source: unknown = parent) => {
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', { data, origin, source: source as MessageEventSource }))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }

  it('imports a record from the assistant and answers with the Patient now shown, to that origin only', async () => {
    renderHook(() => useEmbeddedImport())
    expect(parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'mediprisma:embed-ready' }), '*')
    await send(message('r7'), ASSISTANT)
    expect(importFile).toHaveBeenCalledTimes(1)
    const file = importFile.mock.calls[0][0] as File
    const text = await new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(file) })
    expect(text).toBe(JSON.stringify(bundle('sim-v01')))
    expect(parent.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'mediprisma:embed-imported', requestId: 'r7', ok: true, patientIds: ['sim-v01'] }), ASSISTANT)
  })

  it('imports the record as opened in the clinic of the doctor the assistant names, and as nobody’s without one', async () => {
    renderHook(() => useEmbeddedImport())
    await send({ ...message('r8'), clinicDoctorId: 'DOC1234A' }, ASSISTANT)
    expect(importFile.mock.calls[0][1]).toEqual({ clinicDoctorId: 'DOC1234A' })
    await send(message('r9'), ASSISTANT)
    expect(importFile.mock.calls[1][1]).toBeUndefined()
  })

  // Guard (#804, a must-fix class: one patient's reminders beside another's record): the AI reminders
  // are only ever read back for the patient whose record they came with.
  describe('AI reminders stay with their patient', () => {
    const safetyItems = [{ text: 'K 6.1 偏高', why: 'K 6.1', severity: 'high', drugs: [], evidence: [] }]
    const withItems = (patientId: string, requestId: string) => ({ ...message(requestId), bundle: JSON.stringify(bundle(patientId)), safetyItems })
    const shownFor = (patientId: string) => renderHook(() => useAssistantSafetyItems(patientId)).result.current
    beforeEach(() => useAssistantSafetyStore.getState().clear())

    it('keeps the reminders sent with a record for that patient only', async () => {
      load.mockResolvedValue(['sim-a'])
      renderHook(() => useEmbeddedImport())
      await send(withItems('sim-a', 'r1'), ASSISTANT)
      expect(shownFor('sim-a').map((item) => item.text)).toEqual(['K 6.1 偏高'])
      expect(shownFor('sim-b')).toEqual([])
    })

    it('drops them when the next record is handed over, whoever it is for, and keeps none for a record that did not load', async () => {
      load.mockResolvedValue(['sim-a'])
      renderHook(() => useEmbeddedImport())
      await send(withItems('sim-a', 'r1'), ASSISTANT)
      load.mockResolvedValue(['sim-b'])
      await send({ ...message('r2'), bundle: JSON.stringify(bundle('sim-b')) }, ASSISTANT)
      expect(shownFor('sim-a')).toEqual([])
      expect(shownFor('sim-b')).toEqual([])
      // A record whose import failed leaves none behind either.
      load.mockResolvedValue(['sim-a'])
      await send(withItems('sim-a', 'r3'), ASSISTANT)
      importFile.mockRejectedValueOnce(new Error('格式錯誤'))
      await send(withItems('sim-a', 'r4'), ASSISTANT)
      expect(shownFor('sim-a')).toEqual([])
      // Sent for one patient while another is what loaded: none kept.
      load.mockResolvedValue(['sim-b'])
      await send(withItems('sim-a', 'r5'), ASSISTANT)
      expect(shownFor('sim-a')).toEqual([])
      expect(shownFor('sim-b')).toEqual([])
    })

    it('drops them when the record changes by any other way (import button, demo, clear)', async () => {
      load.mockResolvedValue(['sim-a'])
      renderHook(() => useEmbeddedImport())
      await send(withItems('sim-a', 'r1'), ASSISTANT)
      act(() => notifyBundleChanged())
      expect(shownFor('sim-a')).toEqual([])
    })
  })

  it('takes nothing from another origin or from a window that is not its parent', async () => {
    renderHook(() => useEmbeddedImport())
    await send(message(), 'https://example.com')
    await send(message(), ASSISTANT, window)
    expect(importFile).not.toHaveBeenCalled()
  })

  it('answers a failed import with the error and no patient', async () => {
    importFile.mockRejectedValue(new Error('格式錯誤'))
    renderHook(() => useEmbeddedImport())
    await send(message('r9'), ASSISTANT)
    expect(parent.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ requestId: 'r9', ok: false, error: '格式錯誤' }), ASSISTANT)
    expect(load).not.toHaveBeenCalled()
  })

  const signInMessage = (requestId = 's1') => ({
    source: 'mediprisma-ai-assistant', type: 'mediprisma:embed-sign-in', version: 1, requestId, uid: 'uid-synthetic', token: 'custom-token',
  })

  it("signs in as the assistant's account and answers that origin only", async () => {
    renderHook(() => useEmbeddedImport())
    await send(signInMessage('s2'), ASSISTANT)
    expect(signIn).toHaveBeenCalledWith('uid-synthetic', 'custom-token')
    expect(parent.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'mediprisma:embed-signed-in', requestId: 's2', ok: true }), ASSISTANT)
    expect(importFile).not.toHaveBeenCalled()
  })

  it('takes no sign-in from another origin, and answers a failed one with the error', async () => {
    renderHook(() => useEmbeddedImport())
    await send(signInMessage(), 'https://example.com')
    expect(signIn).not.toHaveBeenCalled()
    signIn.mockRejectedValue(new Error('auth/invalid-custom-token'))
    await send(signInMessage('s3'), ASSISTANT)
    expect(parent.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ requestId: 's3', ok: false, error: 'auth/invalid-custom-token' }), ASSISTANT)
  })

  const lendMessage = (requestId = 'l1') => ({ source: 'mediprisma-ai-assistant', type: 'mediprisma:embed-lend-sign-in', version: 1, requestId })

  it("lends this browser's sign-in to the assistant alone, and nothing for a guest", async () => {
    renderHook(() => useEmbeddedImport())
    lend.mockResolvedValue('id-token-synthetic')
    await send(lendMessage(), 'https://example.com')
    expect(lend).not.toHaveBeenCalled()
    await send(lendMessage('l2'), ASSISTANT)
    expect(parent.postMessage).toHaveBeenLastCalledWith(
      { source: 'mediprisma', type: 'mediprisma:embed-lent-sign-in', version: 1, requestId: 'l2', ok: true, idToken: 'id-token-synthetic' }, ASSISTANT)
    lend.mockResolvedValue(null)
    await send(lendMessage('l3'), ASSISTANT)
    expect(parent.postMessage).toHaveBeenLastCalledWith(
      { source: 'mediprisma', type: 'mediprisma:embed-lent-sign-in', version: 1, requestId: 'l3', ok: false }, ASSISTANT)
  })

  const navigateMessage = (view: string, requestId = 'n1') => ({
    source: 'mediprisma-ai-assistant', type: 'mediprisma:embed-navigate', version: 1, requestId, view,
  })

  it('shows 自訂摘要 or the record when the assistant asks, and answers which', async () => {
    renderHook(() => useEmbeddedImport())
    await send(navigateMessage('custom-summary', 'n2'), ASSISTANT)
    expect(revealTab).toHaveBeenCalledWith('medical-summary', { summaryView: 'custom' })
    expect(parent.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'mediprisma:embed-navigated', requestId: 'n2', ok: true, view: 'custom-summary' }), ASSISTANT)
    await send(navigateMessage('record', 'n3'), ASSISTANT)
    expect(revealRecord).toHaveBeenCalledTimes(1)
    expect(parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'n3', ok: true, view: 'record' }), ASSISTANT)
  })

  it('answers a view it does not have as not shown, and moves nothing for another origin', async () => {
    renderHook(() => useEmbeddedImport())
    await send(navigateMessage('custom-summary'), 'https://example.com')
    await send(navigateMessage('timeline', 'n4'), ASSISTANT)
    expect(revealTab).not.toHaveBeenCalled()
    expect(revealRecord).not.toHaveBeenCalled()
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ requestId: 'n4', ok: false }), ASSISTANT)
  })

  it('opens any clinical tab, or 標準摘要, and answers with the view, the mode and the patient', async () => {
    useEmbedViewStore.setState({ listedLeftTabs: ['overview', 'patient', 'visits', 'reports', 'meds', 'documents'], leftTab: 'overview' })
    renderHook(() => useEmbeddedImport())
    await send({ ...navigateMessage('meds', 'n5'), compact: true }, ASSISTANT)
    expect(useEmbedViewStore.getState().leftRequest?.tab).toBe('meds')
    expect(useEmbedViewStore.getState().compact).toBe(true)
    expect(revealRecord).toHaveBeenCalledTimes(1)
    expect(parent.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'mediprisma:embed-navigated', requestId: 'n5', ok: true, view: 'meds', compact: true, patientIds: ['sim-v01'] }), ASSISTANT)
    await send(navigateMessage('standard-summary', 'n6'), ASSISTANT)
    expect(revealTab).toHaveBeenCalledWith('medical-summary', { summaryView: 'standard' })
    // A message that does not name the mode leaves it as it is.
    expect(useEmbedViewStore.getState().compact).toBe(true)
    await send({ ...navigateMessage('record', 'n7'), compact: false }, ASSISTANT)
    expect(useEmbedViewStore.getState().compact).toBe(false)
  })

  it('opens 安全 only where this browser has it', async () => {
    renderHook(() => useEmbeddedImport())
    await send(navigateMessage('safety', 'n9'), ASSISTANT)
    expect(revealTab).not.toHaveBeenCalled()
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ requestId: 'n9', ok: false }), ASSISTANT)
    useEmbedViewStore.setState({ listedRightTabs: ['medical-summary', 'medication-safety'] })
    await send(navigateMessage('safety', 'n10'), ASSISTANT)
    expect(revealTab).toHaveBeenCalledWith('medication-safety')
    expect(parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'n10', ok: true, view: 'safety' }), ASSISTANT)
  })

  it('opens 醫療計算機 and reports it as itself, not as one of the other features', async () => {
    renderHook(() => useEmbeddedImport())
    await send(navigateMessage('calculator', 'c1'), ASSISTANT)
    expect(revealTab).not.toHaveBeenCalled()
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ requestId: 'c1', ok: false }), ASSISTANT)
    useEmbedViewStore.setState({ listedRightTabs: ['medical-summary', 'medical-calculator'] })
    await send(navigateMessage('calculator', 'c2'), ASSISTANT)
    expect(revealTab).toHaveBeenCalledWith('medical-calculator')
    expect(parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'c2', ok: true, view: 'calculator' }), ASSISTANT)
    await act(async () => {
      useEmbedViewStore.setState({ panel: 'right', rightTab: 'medical-calculator' })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'mediprisma:embed-shown', view: 'calculator' }), ASSISTANT)
  })

  it('opens CDSS on its 「全部」 where the Beta switch lists it, and reports it as itself (#819)', async () => {
    renderHook(() => useEmbeddedImport())
    // Beta off: no CDSS tab, so not shown and nothing asked of the panel.
    await send(navigateMessage('cdss', 'd1'), ASSISTANT)
    expect(revealTab).not.toHaveBeenCalled()
    expect(useEmbedViewStore.getState().cdssAllRequest).toBe(0)
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ requestId: 'd1', ok: false }), ASSISTANT)
    useEmbedViewStore.setState({ listedRightTabs: ['medical-summary', 'clinical-decision-support'] })
    await send({ ...navigateMessage('cdss', 'd2'), compact: true }, ASSISTANT)
    expect(revealTab).toHaveBeenCalledWith('clinical-decision-support')
    expect(useEmbedViewStore.getState().cdssAllRequest).toBe(1)
    expect(parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'd2', ok: true, view: 'cdss', compact: true }), ASSISTANT)
    // Asked again (the doctor has since opened a disease page): asked of the panel again.
    await send(navigateMessage('cdss', 'd3'), ASSISTANT)
    expect(useEmbedViewStore.getState().cdssAllRequest).toBe(2)
    await act(async () => {
      useEmbedViewStore.setState({ panel: 'right', rightTab: 'clinical-decision-support' })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'mediprisma:embed-shown', view: 'cdss' }), ASSISTANT)
  })

  it('opens CDSS in 精簡 from the patient view, where the Beta switch is on (#820)', async () => {
    audience = 'patient'
    // The patient view lists no CDSS tab.
    useEmbedViewStore.setState({ listedRightTabs: ['medical-summary'] })
    const before = renderHook(() => useEmbeddedImport())
    // Beta off: still not there in the professionals' view; nothing changes.
    await send({ ...navigateMessage('cdss', 'p1'), compact: true }, ASSISTANT)
    expect(setAudience).not.toHaveBeenCalled()
    expect(revealTab).not.toHaveBeenCalled()
    expect(useEmbedViewStore.getState().compact).toBe(false)
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ requestId: 'p1', ok: false }), ASSISTANT)
    before.unmount()
    betaFeaturesEnabled = true
    renderHook(() => useEmbeddedImport())
    // Without 精簡 the view stays the patient's, which has no CDSS.
    await send(navigateMessage('cdss', 'p2'), ASSISTANT)
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ requestId: 'p2', ok: false }), ASSISTANT)
    await send({ ...navigateMessage('cdss', 'p3'), compact: true }, ASSISTANT)
    expect(setAudience).toHaveBeenCalledWith('medical')
    expect(revealTab).toHaveBeenCalledWith('clinical-decision-support')
    expect(parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'p3', ok: true, view: 'cdss', compact: true }), ASSISTANT)
  })

  it('opens 安全 in 精簡 from the patient view for a record with AI reminders, and only then', async () => {
    audience = 'patient'
    useEmbedViewStore.setState({ listedRightTabs: ['medical-summary'] })
    renderHook(() => useEmbeddedImport())
    act(() => useAssistantSafetyStore.getState().clear())
    await send({ ...navigateMessage('safety', 's1'), compact: true }, ASSISTANT)
    expect(setAudience).not.toHaveBeenCalled()
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ requestId: 's1', ok: false }), ASSISTANT)
    act(() => useAssistantSafetyStore.getState().set('sim-v01', [{ text: 'K 6.1', why: '', severity: 'high', drugs: [], evidence: [], unchecked: false }]))
    await send({ ...navigateMessage('safety', 's2'), compact: true }, ASSISTANT)
    expect(setAudience).toHaveBeenCalledWith('medical')
    expect(revealTab).toHaveBeenCalledWith('medication-safety')
    expect(parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ requestId: 's2', ok: true, view: 'safety', compact: true }), ASSISTANT)
    act(() => useAssistantSafetyStore.getState().clear())
  })

  it('shows the medical professional view in 精簡, and leaves the audience alone otherwise', async () => {
    audience = 'patient'
    renderHook(() => useEmbeddedImport())
    await send(navigateMessage('overview', 'a1'), ASSISTANT)
    expect(setAudience).not.toHaveBeenCalled()
    await send({ ...navigateMessage('overview', 'a2'), compact: true }, ASSISTANT)
    expect(setAudience).toHaveBeenCalledWith('medical')
  })

  it('answers a tab this patient does not have as not shown, and moves nothing', async () => {
    useEmbedViewStore.setState({ listedLeftTabs: ['overview', 'patient'] })
    renderHook(() => useEmbeddedImport())
    await send(navigateMessage('last-outpatient', 'n8'), ASSISTANT)
    expect(revealRecord).not.toHaveBeenCalled()
    expect(useEmbedViewStore.getState().leftRequest).toBeNull()
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ requestId: 'n8', ok: false }), ASSISTANT)
  })

  it('leaves the mode as it was when the view asked for is not shown', async () => {
    useEmbedViewStore.setState({ listedLeftTabs: ['overview', 'patient'] })
    renderHook(() => useEmbeddedImport())
    await send({ ...navigateMessage('last-outpatient', 'n11'), compact: true }, ASSISTANT)
    await send({ ...navigateMessage('safety', 'n12'), compact: true }, ASSISTANT)
    expect(useEmbedViewStore.getState().compact).toBe(false)
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ requestId: 'n12', ok: false }), ASSISTANT)
  })

  it('takes the 精簡 mode from the assistant only, and only as a yes or no', async () => {
    expect(isEmbedNavigateMessage({ ...navigateMessage('overview'), compact: 'yes' })).toBe(false)
    renderHook(() => useEmbeddedImport())
    await send({ ...navigateMessage('overview'), compact: true }, 'https://example.com')
    expect(useEmbedViewStore.getState().compact).toBe(false)
  })

  it('reports the patient and view it shows to the assistant once it has spoken, and to nobody before', async () => {
    useEmbedViewStore.setState({ leftTab: 'overview', listedLeftTabs: ['overview', 'meds'] })
    renderHook(() => useEmbeddedImport())
    await send(message('r1'), 'https://example.com')
    expect(parent.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'mediprisma:embed-shown' }), expect.anything())
    await send(message('r2'), ASSISTANT)
    expect(parent.postMessage).toHaveBeenLastCalledWith(
      { source: 'mediprisma', type: 'mediprisma:embed-shown', version: 1, view: 'overview', patientIds: ['sim-v01'] }, ASSISTANT)
    await act(async () => {
      useEmbedViewStore.setState({ leftTab: 'meds' })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'mediprisma:embed-shown', view: 'meds' }), ASSISTANT)
  })

  it('counts as framed once the assistant hands a record or asks for a view, and not for anyone else', async () => {
    renderHook(() => useEmbeddedImport())
    await send(message('f1'), 'https://example.com')
    await send(navigateMessage('overview', 'f2'), 'https://example.com')
    expect(useEmbedViewStore.getState().framed).toBe(false)
    await send(message('f3'), ASSISTANT)
    expect(useEmbedViewStore.getState().framed).toBe(true)
  })

  it('does nothing when the app is not framed', async () => {
    Object.defineProperty(window, 'parent', original)
    renderHook(() => useEmbeddedImport())
    await send(message(), ASSISTANT, window)
    expect(importFile).not.toHaveBeenCalled()
  })
})

describe('shownView', () => {
  it('names the panel on screen: a clinical tab, a 醫療摘要 view, or another feature', () => {
    expect(shownView({ panel: 'left', leftTab: 'reports', rightTab: 'medical-summary', summaryView: 'standard' })).toBe('reports')
    expect(shownView({ panel: 'right', leftTab: 'reports', rightTab: 'medical-summary', summaryView: 'custom' })).toBe('custom-summary')
    expect(shownView({ panel: 'right', leftTab: 'reports', rightTab: 'medical-summary', summaryView: 'standard' })).toBe('standard-summary')
    expect(shownView({ panel: 'right', leftTab: 'reports', rightTab: 'ips-export', summaryView: 'standard' })).toBe('features')
    expect(shownView({ panel: 'right', leftTab: 'reports', rightTab: 'medication-safety', summaryView: 'standard' })).toBe('safety')
    expect(shownView({ panel: 'right', leftTab: 'reports', rightTab: 'medical-calculator', summaryView: 'standard' })).toBe('calculator')
    expect(shownView({ panel: 'right', leftTab: 'reports', rightTab: 'clinical-decision-support', summaryView: 'standard' })).toBe('cdss')
    // A visit or trend detail drawn over the right panel is read as its clinical tab.
    expect(shownView({ panel: 'right', leftTab: 'visits', rightTab: 'medical-summary', summaryView: 'standard', detailOpen: true })).toBe('visits')
    expect(shownView({ panel: 'left', leftTab: null, rightTab: 'medical-summary', summaryView: 'standard' })).toBeNull()
  })
})

describe('embedded import: which panel is on screen', () => {
  it('is the asked one on the phone and while both show, and the other one once a side is collapsed', () => {
    expect(visiblePanel({ isLargeScreen: false, collapsed: null, mobileView: 'right' })).toBe('right')
    expect(visiblePanel({ isLargeScreen: true, collapsed: null, mobileView: 'left' })).toBe('left')
    // Opened onto 用藥, then the reader collapses the left panel: only the right shows.
    expect(visiblePanel({ isLargeScreen: true, collapsed: 'left', mobileView: 'left' })).toBe('right')
    expect(visiblePanel({ isLargeScreen: true, collapsed: 'right', mobileView: 'right' })).toBe('left')
    // The desktop collapse does not apply to the phone layout.
    expect(visiblePanel({ isLargeScreen: false, collapsed: 'left', mobileView: 'left' })).toBe('left')
  })
})
