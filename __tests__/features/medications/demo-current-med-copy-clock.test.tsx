import { act, fireEvent, render, renderHook, within } from '@testing-library/react'
import { MedListCard } from '@/features/clinical-summary/medications/MedListCard'
import { OverviewMedsSection } from '@/features/clinical-summary/overview/components/OverviewMedsSection'
import { useOverviewMeds } from '@/features/clinical-summary/overview/hooks/useOverviewMeds'
import { buildOverviewWindowOnDay } from '@/features/clinical-summary/overview/utils/overview-selectors'
import { DEMO_DATA_AS_OF_MS } from '@/src/shared/constants/demo-data.constants'
import { taipeiDay } from '@/src/core/utils/calendar-day'

const WALL_CLOCK = Date.parse('2026-12-31T12:00:00+08:00')

jest.mock('@/src/shared/hooks/use-now.hook', () => ({ useNow: () => WALL_CLOCK }))
jest.mock('@/src/application/hooks/ai-generation/ai-data-source', () => ({
  isDemoDataActive: () => true,
}))
jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({
  usePatient: () => ({ patient: { id: 'demo-patient-1' } }),
}))
jest.mock('@/src/application/providers/language.provider', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { zhTW: translations } = require('@/src/shared/i18n/locales/zh-TW')
  return { useLanguage: () => ({ t: translations, locale: 'zh-TW' }) }
})
jest.mock('@/src/application/providers/audience.provider', () => ({
  useAudience: () => ({ audience: 'medical' }),
}))
jest.mock('@/src/application/providers/auth.provider', () => ({
  useAuth: () => ({ user: { uid: 'doc-1' }, anonymousUid: null }),
}))
jest.mock('@/src/application/providers/right-detail.provider', () => ({
  useRightDetail: () => ({ detail: null, toggleDetail: jest.fn(), showDetail: jest.fn() }),
}))
jest.mock('@/src/application/providers/right-panel.provider', () => ({
  useRightPanel: () => ({ revealTab: jest.fn() }),
}))
jest.mock('@/src/application/providers/clinical-tab-activity.provider', () => ({
  useClinicalTabActivity: () => true,
}))
jest.mock('@/src/application/telemetry/usage-analytics', () => ({
  trackEvent: jest.fn(),
  markUserTrigger: jest.fn(),
  useTrackView: jest.fn(),
}))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), dismiss: jest.fn() } }))

const THREE_DAY = {
  resourceType: 'MedicationRequest',
  id: 'three-day',
  status: 'active',
  intent: 'order',
  authoredOn: '2026-12-01T09:00:00+08:00',
  medicationCodeableConcept: { text: 'BETAMETHASONE' },
  dispenseRequest: { expectedSupplyDuration: { value: 3, unit: 'days', code: 'd' } },
}

jest.mock('@/src/application/hooks/clinical-data/use-clinical-data-query.hook', () => ({
  useClinicalData: () => ({
    medications: [THREE_DAY],
    allergies: [],
    immunizations: [],
    medicationRemainingSummaries: [],
    resourceReady: { medications: true, allergies: true },
    error: null,
  }),
}))

describe('demo current-medication copy clock', () => {
  let writeText: jest.Mock

  beforeEach(() => {
    writeText = jest.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
  })

  it('dates both copy entries on the demo as-of day and keeps the still-current prescription', async () => {
    const asOfDay = taipeiDay(DEMO_DATA_AS_OF_MS)
    expect(asOfDay).toBe('2026-12-02')

    render(<MedListCard />)
    expect(within(document.body).getByRole('button', { name: /使用中 \(1\)/ })).toBeInTheDocument()
    expect(within(document.body).getByText('BETAMETHASONE')).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screenCopyButton())
    })
    const tabText = writeText.mock.calls.at(-1)?.[0] as string
    expect(tabText.split('\n')[0]).toContain('2026/12/02')
    expect(tabText).toContain('BETAMETHASONE')
    expect(tabText).not.toContain('2026/12/31')

    const { result } = renderHook(() => useOverviewMeds(
      [THREE_DAY],
      buildOverviewWindowOnDay(3, asOfDay),
      'medical',
      'zh-TW',
      DEMO_DATA_AS_OF_MS,
    ))
    render(<OverviewMedsSection data={result.current.meds} fit={{ bounded: false }} />)
    await act(async () => {
      fireEvent.click(within(document.getElementById('overview-section-meds')!).getByRole('button', { name: '複製' }))
    })
    expect(writeText.mock.calls.at(-1)?.[0]).toBe(tabText)
  })
})

function screenCopyButton() {
  return within(document.body).getAllByRole('button', { name: '複製' })[0]
}
