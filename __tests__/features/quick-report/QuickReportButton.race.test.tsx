import { act, fireEvent, render, screen } from '@testing-library/react'
import { QuickReportButton } from '@/features/quick-report/components/QuickReportButton'

const deferred: Array<(value: unknown) => void> = []
jest.mock('@/features/quick-report/screenshot', () => ({
  patientSecrets: () => [],
  preloadScreenshot: () => {},
  captureReportScreenshot: () => new Promise((resolve) => deferred.push(resolve)),
}))
// A stub panel: shows the attachment and offers 勾選 / 取消勾選 / 關閉.
jest.mock('next/dynamic', () => () => function Panel(props: any) {
  return (
    <div>
      <span data-testid="shot">{props.screenshot.status}</span>
      <button onClick={() => props.onAttachScreenshot(true)}>勾選</button>
      <button onClick={() => props.onAttachScreenshot(false)}>取消勾選</button>
      <button onClick={() => props.onOpenChange(false)}>關閉</button>
    </div>
  )
})
jest.mock('@/src/application/providers/language.provider', () => ({ useLanguage: () => ({ t: {} }) }))
jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({ usePatient: () => ({ patient: null }) }))

const ready = (url: string) => ({ status: 'ready', image: { contentType: 'image/jpeg', data: 'x' }, url, masked: true })

beforeEach(() => {
  deferred.length = 0
  global.URL.revokeObjectURL = jest.fn()
})

it('opens without taking a screenshot; only ticking takes one', async () => {
  render(<QuickReportButton />)
  fireEvent.click(screen.getByRole('button', { name: '回報' }))
  expect(screen.getByTestId('shot')).toHaveTextContent('off')
  expect(deferred).toHaveLength(0)

  fireEvent.click(screen.getByText('勾選'))
  expect(screen.getByTestId('shot')).toHaveTextContent('capturing')
  expect(deferred).toHaveLength(1)
  await act(async () => deferred[0](ready('blob:1')))
  expect(screen.getByTestId('shot')).toHaveTextContent('ready')

  fireEvent.click(screen.getByText('取消勾選'))
  expect(screen.getByTestId('shot')).toHaveTextContent('off')
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1')
})

it('drops a capture that finishes after unticking or closing', async () => {
  render(<QuickReportButton />)
  const report = screen.getByRole('button', { name: '回報' })
  fireEvent.click(report)
  fireEvent.click(screen.getByText('勾選'))
  fireEvent.click(screen.getByText('取消勾選')) // unticked while capture 1 runs
  await act(async () => deferred[0](ready('blob:1')))
  expect(screen.getByTestId('shot')).toHaveTextContent('off')
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1')

  fireEvent.click(screen.getByText('勾選'))
  fireEvent.click(screen.getByText('關閉')) // closed while capture 2 runs
  fireEvent.click(report)
  expect(screen.getByTestId('shot')).toHaveTextContent('off')
  await act(async () => deferred[1](ready('blob:2')))
  expect(screen.getByTestId('shot')).toHaveTextContent('off')
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:2')
})
