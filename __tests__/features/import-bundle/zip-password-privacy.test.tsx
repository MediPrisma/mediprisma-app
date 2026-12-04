// The 身分證字號 that opens a 健保快易通 zip is used for decryption only: it must
// never reach storage, the network, the console or analytics. Synthetic zip only.
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import { createRef } from 'react'
import { BundleFileInput, type BundleFileInputHandle } from '@/features/import-bundle/components/BundleFileInput'
import { prepareLocalImportFile } from '@/features/import-bundle/services/local-import-file.service'
import type { ImportBundleOptions } from '@/features/import-bundle/hooks/useImportBundle'

// A made-up ID in the right shape that belongs to no one.
const PASSWORD = 'Z900000001'
const WRONG = 'Z911111119'
const BUNDLE = {
  resourceType: 'Bundle',
  type: 'collection',
  entry: [{ resource: { resourceType: 'Patient', id: 'synthetic-patient', gender: 'female' } }],
}

async function encryptedZip(): Promise<File> {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { password: PASSWORD, useWebWorkers: false })
  await writer.add('MHBJSON_synthetic.json', new Uint8ArrayReader(new TextEncoder().encode(JSON.stringify(BUNDLE))))
  const bytes = await writer.close()
  const file = new File([bytes as BlobPart], 'MHBJSON_synthetic.zip', { type: 'application/zip' })
  // jsdom's File has no arrayBuffer(); browsers do.
  Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.slice().buffer })
  return file
}

type Sink = { name: string, calls: () => unknown[][] }

function watchSinks(): Sink[] {
  const sinks: Sink[] = []
  const spy = <T extends object>(name: string, target: T, method: keyof T) => {
    if (typeof target[method] !== 'function') (target as any)[method] = () => undefined
    const mock = jest.spyOn(target as any, method as any)
    sinks.push({ name, calls: () => mock.mock.calls })
  }
  spy('localStorage/sessionStorage.setItem', Storage.prototype, 'setItem')
  spy('fetch', globalThis, 'fetch' as never)
  spy('XMLHttpRequest.open', XMLHttpRequest.prototype, 'open')
  spy('XMLHttpRequest.send', XMLHttpRequest.prototype, 'send')
  spy('navigator.sendBeacon', navigator, 'sendBeacon' as never)
  spy('gtag', window as any, 'gtag')
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) spy(`console.${level}`, console, level)
  return sinks
}

function leaked(sinks: Sink[], secret: string): string[] {
  const seen = (value: unknown): boolean => {
    try {
      return typeof value === 'string' ? value.toUpperCase().includes(secret) : JSON.stringify(value)?.toUpperCase().includes(secret) ?? false
    } catch {
      return false
    }
  }
  return sinks.filter((sink) => sink.calls().some((args) => args.some(seen))).map((sink) => sink.name)
}

describe('健保快易通 zip password', () => {
  afterEach(() => jest.restoreAllMocks())

  it('asks for the ID, retries a wrong one, imports the JSON, and leaks it nowhere', async () => {
    const sinks = watchSinks()
    ;(window as any).dataLayer = []
    const imported: File[] = []
    const importFile = jest.fn(async (file: File, options?: ImportBundleOptions) => {
      // The real file → JSON → FHIR preparation the app runs.
      await prepareLocalImportFile(file, options?.zipPassword)
      imported.push(file)
    })
    const ref = createRef<BundleFileInputHandle>()
    render(<BundleFileInput ref={ref} importFile={importFile} />)

    await ref.current!.importPicked(await encryptedZip())
    const field = await screen.findByLabelText('身分證字號')

    fireEvent.change(field, { target: { value: WRONG } })
    fireEvent.click(screen.getByRole('button', { name: '解開並匯入' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('身分證字號不正確')

    fireEvent.change(screen.getByLabelText('身分證字號'), { target: { value: PASSWORD.toLowerCase() } })
    fireEvent.click(screen.getByRole('button', { name: '解開並匯入' }))
    await waitFor(() => expect(imported).toHaveLength(1))
    await waitFor(() => expect(screen.queryByLabelText('身分證字號')).not.toBeInTheDocument())

    for (const secret of [PASSWORD, WRONG]) {
      expect(leaked(sinks, secret)).toEqual([])
      expect(JSON.stringify((window as any).dataLayer).toUpperCase()).not.toContain(secret)
      for (const storage of [localStorage, sessionStorage]) {
        const all = Object.keys(storage).map((key) => `${key}=${storage.getItem(key)}`).join('\n').toUpperCase()
        expect(all).not.toContain(secret)
      }
      expect(document.body.innerHTML.toUpperCase()).not.toContain(secret)
    }
  })

  it('cancelling the prompt imports nothing', async () => {
    const importFile = jest.fn(async (file: File, options?: ImportBundleOptions) => {
      await prepareLocalImportFile(file, options?.zipPassword)
    })
    const ref = createRef<BundleFileInputHandle>()
    render(<BundleFileInput ref={ref} importFile={importFile} />)
    await ref.current!.importPicked(await encryptedZip())
    fireEvent.change(await screen.findByLabelText('身分證字號'), { target: { value: PASSWORD } })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByLabelText('身分證字號')).not.toBeInTheDocument())
    expect(importFile).toHaveBeenCalledTimes(1) // only the first, password-less attempt
    expect(importFile.mock.calls[0][1]?.zipPassword).toBeUndefined()
  })
})
