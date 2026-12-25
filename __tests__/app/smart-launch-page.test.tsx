import { fireEvent, render, screen } from '@testing-library/react'
import SmartLaunchPage from '@/app/smart/launch/page'

const mockAuthorize = jest.fn()

jest.mock('fhirclient', () => ({
  __esModule: true,
  default: { oauth2: { authorize: (...args: unknown[]) => mockAuthorize(...args) } },
}))

const UNTRUSTED_ISS = 'http://192.0.2.10:30808/v/r4/fhir'

describe('SMART launch page with an issuer outside the trusted list', () => {
  beforeEach(() => {
    mockAuthorize.mockReset()
    window.history.pushState({}, '', `/smart/launch?iss=${encodeURIComponent(UNTRUSTED_ISS)}`)
  })

  it('waits for confirmation, then authorizes against the confirmed issuer', async () => {
    mockAuthorize.mockResolvedValue(undefined)
    render(<SmartLaunchPage />)

    fireEvent.click(await screen.findByRole('button', { name: /繼續連線/ }))

    await screen.findByText(/正在啟動 SMART/)
    expect(mockAuthorize).toHaveBeenCalledWith(expect.objectContaining({ iss: UNTRUSTED_ISS }))
  })

  it('shows why authorization failed instead of staying on the launching screen', async () => {
    mockAuthorize.mockRejectedValue(new Error('Failed to fetch'))
    render(<SmartLaunchPage />)

    fireEvent.click(await screen.findByRole('button', { name: /繼續連線/ }))

    expect(await screen.findByText('Failed to fetch')).toBeInTheDocument()
    expect(screen.getByText(/SMART 啟動已拒絕/)).toBeInTheDocument()
    expect(screen.queryByText(/正在啟動 SMART/)).not.toBeInTheDocument()
  })
})
