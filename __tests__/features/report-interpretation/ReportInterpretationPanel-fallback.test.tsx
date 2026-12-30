// Issue #755: a report interpretation the intranet Luna produced after the
// hospital model failed says so in one small line; an ordinary one does not.
import { render, screen } from '@testing-library/react'

jest.mock('@/src/application/telemetry/usage-analytics', () => ({ trackEvent: jest.fn() }))
jest.mock('@/src/application/hooks/report-interpretation/use-report-interpretation.hook', () => ({
  useReportInterpretation: jest.fn(),
}))

import { useReportInterpretation } from '@/src/application/hooks/report-interpretation/use-report-interpretation.hook'
import { ReportInterpretationPanel } from '@/features/report-interpretation/ReportInterpretationPanel'
import { LanguageProvider } from '@/src/application/providers/language.provider'
import { mergeModelExecutions, modelExecutionNotice } from '@/src/shared/utils/ai-model-execution'

function show(fallbackFrom?: string) {
  jest.mocked(useReportInterpretation).mockReturnValue({
    result: { translation: '合成翻譯', summary: '合成摘要', findings: '合成發現', truncated: false, ...(fallbackFrom ? { fallbackFrom } : {}) },
    isGenerating: false, error: null, generationKey: 'k', hasText: true, isHydrated: true,
    generate: jest.fn(async () => {}), regenerate: jest.fn(async () => {}),
  })
  return render(
    <LanguageProvider>
      <ReportInterpretationPanel reportId="report:1" reportText="Synthetic report" analyticsHost="report-row" />
    </LanguageProvider>,
  )
}

beforeEach(() => localStorage.setItem('medical-note-locale', 'zh-TW'))
afterEach(() => localStorage.clear())

test('a fallback result shows the one-line source', () => {
  show('tvghbrain3.5')
  expect(screen.getByRole('status')).toHaveTextContent('改由 GPT-6 Luna 產生（經醫院 gateway 送至 Azure，Global 處理範圍）。')
})

test('an ordinary result shows no source line', () => {
  show()
  expect(screen.queryByText(/GPT-6 Luna/)).toBeNull()
})

test('a summary where only some cards fell back says only part of it did', () => {
  const hospital = { requestedModelId: 'h', routedModelId: 'h', actualModelId: 'tvghbrain3.5', actualModelIds: ['tvghbrain3.5'] }
  const luna = { requestedModelId: 'h', routedModelId: 'gpt-6-luna', actualModelId: 'gpt-6-luna', actualModelIds: ['gpt-6-luna'], fallbackFrom: 'tvghbrain3.5' }
  expect(modelExecutionNotice(mergeModelExecutions([hospital, luna], hospital), 'zh-TW')).toBe('部分內容改由 GPT-6 Luna 產生（經醫院 gateway 送至 Azure，Global 處理範圍）。')
  expect(modelExecutionNotice(mergeModelExecutions([luna, luna], hospital), 'zh-TW')).toBe('改由 GPT-6 Luna 產生（經醫院 gateway 送至 Azure，Global 處理範圍）。')
})
