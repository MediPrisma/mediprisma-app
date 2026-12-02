import { act, fireEvent, render, screen } from '@testing-library/react'
import { QuickReportButton } from '@/features/quick-report/components/QuickReportButton'

const deferred: Array<{ resolve: (value: unknown) => void; onCloned: () => void }> = []
jest.mock('@/features/quick-report/screenshot', () => ({
  patientSecrets: () => [],
  preloadScreenshot: () => {},
  captureReportScreenshot: (_secrets: string[], onCloned: () => void) =>
    new Promise((resolve) => deferred.push({ resolve, onCloned })),
}))
// A stub panel: shows the attachment and offers 移除 / 關閉.
jest.mock('next/dynamic', () => () => function Panel(props: any) {
  return (
    <div>
      <span data-testid="shot">{props.screenshot.status}</span>
      <button onClick={props.onRemoveScreenshot}>移除</button>
      <button onClick={() => props.onOpenChange(false)}>關閉</button>
    </div>
  )
})
jest.mock('@/src/application/providers/language.provider', () => ({ useLanguage: () => ({ t: {} }) }))
jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({ usePatient: () => ({ patient: null }) }))

const ready = (url: string) => ({ status: 'ready', image: { contentType: 'image/jpeg', data: 'x' }, url })

it('keeps a removed screenshot removed when an older capture finishes later', async () => {
  global.URL.revokeObjectURL = jest.fn()
  render(<QuickReportButton />)
  const report = screen.getByRole('button', { name: '回報' })

  fireEvent.click(report)
  fireEvent.click(report) // a second click before the panel opens is ignored
  expect(deferred).toHaveLength(1)
  act(() => deferred[0].onCloned())
  fireEvent.click(screen.getByText('關閉')) // closed while capture 1 still runs
  fireEvent.click(report)
  act(() => deferred[1].onCloned())
  await act(async () => deferred[1].resolve(ready('blob:2')))
  expect(screen.getByTestId('shot')).toHaveTextContent('ready')

  fireEvent.click(screen.getByText('移除'))
  await act(async () => deferred[0].resolve(ready('blob:1')))
  expect(screen.getByTestId('shot')).toHaveTextContent('removed')
})
