import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import {
  chooseIntranetFallback,
  IntranetFallbackProvider,
} from '@/src/application/providers/intranet-fallback.provider'
import { releaseIntranetFallbackFor, withIntranetFallback } from '@/src/application/stores/intranet-fallback.model'
import { useIntranetFallbackStore } from '@/src/application/stores/intranet-fallback.store'
import { useMedcloudLaunchStore } from '@/src/application/launch/medcloud-launch.store'
import { MODEL_PREF_DEFAULTS, useModelPref, useModelPrefsStore } from '@/src/application/stores/model-prefs.store'
import { useSummaryPrefsStore } from '@/src/application/stores/medical-summary-prefs.store'
import {
  VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID,
  VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID,
} from '@/src/application/launch/medcloud-launch-context'
import { MEDICAL_SUMMARY_MODEL_ID } from '@/src/core/use-cases/medical-summary/generate-medical-summary.use-case'
import { getModelDefinition } from '@/src/shared/constants/ai-models.constants'
import { reportIntranetConnectionOutcome } from '@/src/shared/utils/intranet-connection'
import { IntranetFallbackDialog } from '@/features/intranet-fallback/IntranetFallbackDialog'

const at = (search: string) => window.history.replaceState(null, '', `/app/${search}`)

function mount() {
  return render(<IntranetFallbackProvider><IntranetFallbackDialog /></IntranetFallbackProvider>)
}

beforeEach(() => {
  at('?site=vghtpe')
  useIntranetFallbackStore.getState().reset()
  useMedcloudLaunchStore.getState().clear()
  useModelPrefsStore.setState({ prefs: { ...MODEL_PREF_DEFAULTS } })
})
afterEach(() => {
  cleanup()
  at('')
})

test('連不上或逾時：在院區入口問一次，文案照院區清單', () => {
  mount()
  act(() => reportIntranetConnectionOutcome('unreachable'))
  expect(screen.getByText('無法連線至院內 AI。')).toBeInTheDocument()
  expect(screen.getByText('是否改用雲端 Gemini？本次工作階段的病歷內容會傳送至雲端處理。')).toBeInTheDocument()
  // 同時多個請求失敗：仍只有一個詢問
  act(() => reportIntranetConnectionOutcome('unreachable'))
  expect(screen.getAllByRole('alertdialog')).toHaveLength(1)
})

test.each(['error', 'not-authorized', 'ok'] as const)('%s 不問', (outcome) => {
  mount()
  act(() => reportIntranetConnectionOutcome(outcome))
  expect(screen.queryByRole('alertdialog')).toBeNull()
})

test('沒帶院區的頁面不問', () => {
  at('')
  mount()
  act(() => reportIntranetConnectionOutcome('unreachable'))
  expect(screen.queryByRole('alertdialog')).toBeNull()
})

test('選維持院內模型後，這個工作階段不再問', () => {
  mount()
  act(() => reportIntranetConnectionOutcome('unreachable'))
  fireEvent.click(screen.getByRole('button', { name: '維持院內模型' }))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  act(() => reportIntranetConnectionOutcome('unreachable'))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(window.sessionStorage.getItem('mediprisma.intranet-fallback.v1')).toBe('keep')
})

test('選改用雲端 Gemini：之後讀到的模型改成各功能的 Gemini，不再問，偏好不改寫', () => {
  useMedcloudLaunchStore.getState().setRuntimeModelId(VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID)
  useSummaryPrefsStore.getState().setModelId(VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID)
  const chat = renderHook(() => useModelPref('chat'))
  expect(chat.result.current).toBe(VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID)
  mount()
  act(() => reportIntranetConnectionOutcome('unreachable'))
  fireEvent.click(screen.getByRole('button', { name: '改用雲端 Gemini' }))
  expect(useIntranetFallbackStore.getState().decision).toBe('gemini')
  // 聊天用聊天的預設（不是摘要模型），摘要用摘要的預設
  expect(chat.result.current).toBe(MODEL_PREF_DEFAULTS.chat)
  expect(withIntranetFallback(useSummaryPrefsStore.getState().modelId, MEDICAL_SUMMARY_MODEL_ID)).toBe(MEDICAL_SUMMARY_MODEL_ID)
  expect(getModelDefinition(MODEL_PREF_DEFAULTS.chat)?.provider).toBe('gemini')
  expect(getModelDefinition(MEDICAL_SUMMARY_MODEL_ID)?.provider).toBe('gemini')
  // 持久偏好與啟動模型都沒被改寫：新分頁、院內恢復後仍是原選擇
  expect(useMedcloudLaunchStore.getState().runtimeModelId).toBe(VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID)
  expect(useSummaryPrefsStore.getState().modelId).toBe(VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID)
  act(() => reportIntranetConnectionOutcome('unreachable'))
  expect(screen.queryByRole('alertdialog')).toBeNull()
})

test('改用後重新收到院區啟動（啟動模型又設成 tvghbrain）仍讀成 Gemini', () => {
  chooseIntranetFallback('gemini')
  const chat = renderHook(() => useModelPref('chat'))
  act(() => useMedcloudLaunchStore.getState().setRuntimeModelId(VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID))
  expect(chat.result.current).toBe(MODEL_PREF_DEFAULTS.chat)
})

test('只換院內模型，醫師自己選的雲端模型不動', () => {
  chooseIntranetFallback('gemini')
  expect(withIntranetFallback('claude-fable-5-2', MEDICAL_SUMMARY_MODEL_ID)).toBe('claude-fable-5-2')
})

test('改用後醫師手動選回院內模型：這個分頁回到院內，不再覆寫', () => {
  chooseIntranetFallback('gemini')
  releaseIntranetFallbackFor('claude-fable-5-2')
  expect(useIntranetFallbackStore.getState().decision).toBe('gemini')
  releaseIntranetFallbackFor(VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID)
  expect(useIntranetFallbackStore.getState().decision).toBe('keep')
  expect(withIntranetFallback(VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID, MEDICAL_SUMMARY_MODEL_ID)).toBe(VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID)
})

test('同分頁離開院區入口：沒帶院區的頁面照原偏好，不覆寫', () => {
  chooseIntranetFallback('gemini')
  expect(withIntranetFallback(VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID, MEDICAL_SUMMARY_MODEL_ID)).toBe(MEDICAL_SUMMARY_MODEL_ID)
  at('')
  expect(withIntranetFallback(VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID, MEDICAL_SUMMARY_MODEL_ID)).toBe(VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID)
})

test('決定存在這個分頁：重新載入（新的 store）讀回原決定', async () => {
  chooseIntranetFallback('gemini')
  let decision: string | undefined
  await jest.isolateModulesAsync(async () => {
    const fresh = await import('@/src/application/stores/intranet-fallback.store')
    decision = fresh.useIntranetFallbackStore.getState().decision
  })
  expect(decision).toBe('gemini')
})
