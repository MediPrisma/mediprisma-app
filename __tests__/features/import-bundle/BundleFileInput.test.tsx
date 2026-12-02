import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { renderToString } from 'react-dom/server'

import { BundleFileInput } from '@/features/import-bundle/components/BundleFileInput'

describe('BundleFileInput', () => {
  it('does not expose the extension handoff target in server HTML', () => {
    const html = renderToString(
      <BundleFileInput testId="import-bundle-input" importFile={jest.fn()} />,
    )

    expect(html).not.toContain('import-bundle-input')
  })

  it('publishes the handoff target only after the client stability window', () => {
    jest.useFakeTimers()
    render(<BundleFileInput testId="import-bundle-input" importFile={jest.fn()} />)

    expect(screen.queryByTestId('import-bundle-input')).not.toBeInTheDocument()
    act(() => jest.advanceTimersByTime(999))
    expect(screen.queryByTestId('import-bundle-input')).not.toBeInTheDocument()
    act(() => jest.advanceTimersByTime(1))
    expect(screen.getByTestId('import-bundle-input')).toBeInTheDocument()
    jest.useRealTimers()
  })

  it('passes the viewer hand-off on only when 北榮懷爾抓抓 marked the input, and clears the mark', async () => {
    jest.useFakeTimers()
    const importFile = jest.fn(async () => {})
    render(<BundleFileInput testId="import-bundle-input" importFile={importFile} />)
    act(() => jest.advanceTimersByTime(1000))
    jest.useRealTimers()
    const input = screen.getByTestId('import-bundle-input') as HTMLInputElement
    const file = new File(['{}'], 'synthetic.json', { type: 'application/json' })

    input.setAttribute('data-vghtpe-viewer-handoff', '')
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => expect(importFile).toHaveBeenCalledTimes(1))
    expect(importFile).toHaveBeenLastCalledWith(file, { viewerHandoff: true })
    expect(input.hasAttribute('data-vghtpe-viewer-handoff')).toBe(false)

    // A file someone picks afterwards is not the hand-off.
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => expect(importFile).toHaveBeenCalledTimes(2))
    expect(importFile).toHaveBeenLastCalledWith(file, undefined)
  })
})
