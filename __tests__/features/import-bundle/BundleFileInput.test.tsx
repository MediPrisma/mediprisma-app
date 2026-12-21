import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { renderToString } from 'react-dom/server'

import { BundleFileInput } from '@/features/import-bundle/components/BundleFileInput'
import { useAssistantSafetyStore } from '@/src/application/stores/assistant-safety.store'
import { notifyBundleChanged } from '@/src/shared/utils/reset-on-bundle-change'
import { patientIdsOf } from '@/features/import-bundle/services/embedded-import'
import { runProgressiveImport } from '@/features/import-bundle/services/progressive-import-transaction'

// The transaction's own behaviour has its tests; here it imports the stage and, like the real one,
// reports a failure as an event rather than throwing.
jest.mock('@/features/import-bundle/services/progressive-import-transaction', () => ({
  runProgressiveImport: jest.fn(async (request: { runId: string }, file: File, importFile: (file: File, options?: object) => Promise<void>) => {
    await importFile(file, { progressiveRunId: request.runId }).catch(() => undefined)
  }),
}))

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

  describe('AI reminders handed over with the record (#823)', () => {
    const bundle = (patientId: string) => JSON.stringify({ resourceType: 'Bundle', type: 'collection', entry: [
      { fullUrl: `urn:uuid:${patientId}`, resource: { resourceType: 'Patient', id: patientId } },
      { resource: { resourceType: 'Observation', id: 'obs-k', code: { text: 'K' }, valueQuantity: { value: 6.1, unit: 'mmol/L' } } },
    ] })
    const safetyItems = JSON.stringify([{ text: '合成：鉀離子偏高，留意 ACEI', why: '合成理由', severity: 'high', drugs: ['合成藥'],
      evidence: [{ text: 'K 6.1', source: 'Observation/obs-k' }] }])
    let loaded: string | undefined
    const loadedPatientIds = jest.fn<Promise<string[]>, []>()

    // Like the real import: commits, then signals the record changed (which clears reminders).
    const importFile = jest.fn(async (file: File) => {
      loaded = await file.text()
      notifyBundleChanged()
    })

    async function handOff(file: File, attributes: Record<string, string>) {
      if (!screen.queryByTestId('import-bundle-input')) {
        jest.useFakeTimers()
        render(<BundleFileInput testId="import-bundle-input" importFile={importFile} loadedPatientIds={loadedPatientIds} />)
        act(() => jest.advanceTimersByTime(1000))
        jest.useRealTimers()
      }
      const input = screen.getByTestId('import-bundle-input') as HTMLInputElement
      for (const [name, value] of Object.entries(attributes)) input.setAttribute(name, value)
      const calls = importFile.mock.calls.length
      fireEvent.change(input, { target: { files: [file] } })
      await waitFor(() => expect(importFile).toHaveBeenCalledTimes(calls + 1))
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
      return { input }
    }

    // jsdom's File has no text(); browsers do.
    beforeAll(() => {
      Object.defineProperty(Blob.prototype, 'text', { configurable: true, value(this: Blob) {
        return new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(this) })
      } })
    })
    afterAll(() => { delete (Blob.prototype as { text?: unknown }).text })

    beforeEach(() => {
      loaded = undefined
      importFile.mockClear()
      useAssistantSafetyStore.getState().clear()
      loadedPatientIds.mockImplementation(async () => (loaded ? patientIdsOf(JSON.parse(loaded)) : []))
    })

    it('keeps them after 「在醫析開啟」 has imported the record, with what the record says of their grounds', async () => {
      const { input } = await handOff(new File([bundle('p-1')], 'synthetic.json'), {
        'data-vghtpe-viewer-handoff': '', 'data-medcloud-safety-items': safetyItems,
      })
      expect(input.hasAttribute('data-medcloud-safety-items')).toBe(false)
      expect(importFile).toHaveBeenLastCalledWith(expect.any(File), { viewerHandoff: true })
      // Written after the import's own clear, not wiped by it.
      await waitFor(() => expect(useAssistantSafetyStore.getState().patientId).toBe('p-1'))
      expect(useAssistantSafetyStore.getState().items).toEqual([expect.objectContaining({
        text: '合成：鉀離子偏高，留意 ACEI', severity: 'high',
        evidence: [expect.objectContaining({ record: expect.objectContaining({ resourceId: 'obs-k', label: 'K 6.1 mmol/L' }) })],
      })])

      // Another patient's record opened afterwards leaves none of them.
      await handOff(new File([bundle('p-2')], 'synthetic.json'), {})
      expect(useAssistantSafetyStore.getState().items).toEqual([])
    })

    it('keeps them after the 院內 stage of a progressive import', async () => {
      const request = JSON.stringify({ version: 1, requestId: 'req-1', runId: 'run-1', stage: 'hospital', expectedImportId: 'import-1' })
      await handOff(new File([bundle('p-1')], 'synthetic.json'), {
        'data-medcloud-progressive-request': request, 'data-medcloud-safety-items': safetyItems,
      })
      expect(runProgressiveImport).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(useAssistantSafetyStore.getState().patientId).toBe('p-1'))
      expect(useAssistantSafetyStore.getState().items).toHaveLength(1)
    })

    it('shows none, and imports as before, when they are broken, for another patient, or the import fails', async () => {
      await handOff(new File([bundle('p-1')], 'synthetic.json'), { 'data-medcloud-safety-items': '{not json' })
      expect(loaded).toBe(bundle('p-1'))
      expect(useAssistantSafetyStore.getState().items).toEqual([])

      // The record they were written for is not the one now loaded.
      loadedPatientIds.mockResolvedValueOnce(['p-9'])
      await handOff(new File([bundle('p-1')], 'synthetic.json'), { 'data-medcloud-safety-items': safetyItems })
      expect(useAssistantSafetyStore.getState().items).toEqual([])

      // An import that does not commit keeps none, though the same patient is still loaded.
      useAssistantSafetyStore.getState().set('p-1', [{ text: '舊的', why: '', severity: 'low', drugs: [], evidence: [], unchecked: false }])
      importFile.mockImplementationOnce(async () => { throw new Error('synthetic failure') })
      await handOff(new File([bundle('p-1')], 'synthetic.json'), { 'data-medcloud-safety-items': safetyItems })
      expect(useAssistantSafetyStore.getState().items).toEqual([])
    })
  })
})
