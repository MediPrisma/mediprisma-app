/**
 * @jest-environment node
 */
// Synthetic zips only — never a real 健保快易通 download.
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import { isZipBytes, unlockZip, ZipContentError } from '@/features/import-bundle/services/encrypted-zip'

// A made-up ID in the format (letter + 9 digits) that belongs to no one.
const PASSWORD = 'Z900000001'
const JSON_TEXT = JSON.stringify({ synthetic: true, records: [] })
const text = (bytes: ArrayBuffer) => new TextDecoder().decode(bytes)
const raw = (value: string) => new TextEncoder().encode(value).buffer as ArrayBuffer

async function makeZip(files: Record<string, string>, options: { password?: string, zipCrypto?: boolean } = {}): Promise<ArrayBuffer> {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, ...options })
  for (const [name, text] of Object.entries(files)) await writer.add(name, new TextReader(text))
  const bytes = await writer.close()
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

describe('encrypted zip import', () => {
  it.each([
    ['ZipCrypto', true],
    ['AES', false],
  ])('opens a %s zip with the right password', async (_label, zipCrypto) => {
    const zip = await makeZip({ 'MHBJSON_synthetic.json': JSON_TEXT }, { password: PASSWORD, zipCrypto })
    expect(isZipBytes(zip)).toBe(true)
    await expect(unlockZip(zip)).rejects.toMatchObject({ name: 'ZipPasswordError', wrong: false })
    expect(text(await unlockZip(zip, PASSWORD))).toBe(JSON_TEXT)
  })

  it('accepts the ID typed in lower case or with spaces', async () => {
    const zip = await makeZip({ 'a.json': JSON_TEXT }, { password: PASSWORD, zipCrypto: true })
    expect(text(await unlockZip(zip, ` ${PASSWORD.toLowerCase()} `))).toBe(JSON_TEXT)
  })

  it.each([true, false])('rejects a wrong password with ZipPasswordError (zipCrypto=%s), then opens on retry', async (zipCrypto) => {
    const zip = await makeZip({ 'a.json': JSON_TEXT }, { password: PASSWORD, zipCrypto })
    // Many wrong guesses so the 1-in-256 ZipCrypto check-byte collision is exercised too.
    for (let i = 0; i < 40; i += 1) {
      await expect(unlockZip(zip, `Z9${String(i).padStart(8, '0')}x`)).rejects.toMatchObject({ name: 'ZipPasswordError', wrong: true })
    }
    expect(text(await unlockZip(zip, PASSWORD))).toBe(JSON_TEXT)
  })

  it('keeps the password out of every error message', async () => {
    const zip = await makeZip({ 'a.json': JSON_TEXT }, { password: PASSWORD })
    const error = await unlockZip(zip, 'Y912345678').catch((e) => e)
    expect(String(error.message)).not.toContain('Y912345678')
  })

  it('opens an unencrypted zip without a password', async () => {
    const zip = await makeZip({ 'a.json': JSON_TEXT })
    expect(text(await unlockZip(zip))).toBe(JSON_TEXT)
  })

  it('ignores macOS resource forks and reports zips without exactly one JSON', async () => {
    const withFork = await makeZip({ 'a.json': JSON_TEXT, '__MACOSX/._a.json': 'x' })
    expect(text(await unlockZip(withFork))).toBe(JSON_TEXT)
    await expect(unlockZip(await makeZip({ 'a.pdf': 'x' }))).rejects.toMatchObject({ reason: 'no-json' })
    await expect(unlockZip(await makeZip({ 'a.json': '{}', 'b.json': '{}' }))).rejects.toMatchObject({ reason: 'many-json' })
    await expect(unlockZip(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]).buffer)).rejects.toBeInstanceOf(ZipContentError)
  })

  it('picks the one .json next to a README.txt, and a lone .txt when there is no .json', async () => {
    expect(text(await unlockZip(await makeZip({ 'data.json': JSON_TEXT, 'README.txt': 'notes' })))).toBe(JSON_TEXT)
    expect(text(await unlockZip(await makeZip({ 'data.txt': JSON_TEXT })))).toBe(JSON_TEXT)
  })

  it('rejects a stored entry whose bytes changed but still parse as JSON', async () => {
    const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, level: 0 })
    await writer.add('data.json', new TextReader('[1]'))
    const bytes = await writer.close()
    bytes[Buffer.from(bytes).indexOf('[1]') + 1] = 0x32 // '1' -> '2', CRC left as it was
    await expect(unlockZip(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer))
      .rejects.toMatchObject({ reason: 'unreadable' })
  })

  it('tells JSON apart from a zip', async () => {
    expect(isZipBytes(raw(JSON_TEXT))).toBe(false)
    expect(isZipBytes(new ArrayBuffer(0))).toBe(false)
  })
})

