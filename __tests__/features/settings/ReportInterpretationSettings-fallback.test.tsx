import { cleanup, render, screen } from '@testing-library/react'
import { ReportInterpretationSettings } from '@/features/settings/components/ReportInterpretationSettings'
import { LanguageProvider } from '@/src/application/providers/language.provider'
import { useIntranetFallbackStore } from '@/src/application/stores/intranet-fallback.store'
import {
  REPORT_INTERPRETATION_DEFAULT_MODEL_ID,
  useReportInterpretationPrefsStore,
} from '@/src/application/stores/report-interpretation-prefs.store'
import { VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID } from '@/src/application/launch/medcloud-launch-context'
import { getModelDefinition } from '@/src/shared/constants/ai-models.constants'

// #773：院區入口上已改用雲端 Gemini 時，報告解讀設定顯示實際執行的 Gemini，
// 不顯示已不會用到的院內模型；持久偏好不動。
afterEach(() => {
  cleanup()
  useIntranetFallbackStore.getState().reset()
  window.history.replaceState(null, '', '/')
})

test('改用 Gemini 後設定顯示實際使用的 Gemini', () => {
  window.history.replaceState(null, '', '/app/?site=vghtpe')
  useReportInterpretationPrefsStore.setState({ modelId: VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID })
  useIntranetFallbackStore.getState().choose('gemini')
  render(<LanguageProvider><ReportInterpretationSettings /></LanguageProvider>)
  const label = getModelDefinition(REPORT_INTERPRETATION_DEFAULT_MODEL_ID)?.label ?? ''
  expect(label).not.toBe('')
  expect(screen.getByRole('combobox')).toHaveTextContent(label)
  expect(useReportInterpretationPrefsStore.getState().modelId).toBe(VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID)
})
