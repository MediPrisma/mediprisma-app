// Opens the password-protected zip that 健保快易通 hands out for 健康存摺 JSON
// (「健康存摺 → 下載專區 → JSON下載」, e.g. MHBJSON_1151204_1.zip; the password is
// the holder's 身分證字號) so the JSON inside can go through the normal import.
//
// The password is used for decryption only: it is never stored, sent, logged
// or put into an error message. Everything happens in this tab, in memory.
import type { Entry, FileEntry } from '@zip.js/zip.js'

/** "PK\x03\x04" — the local file header every zip archive starts with. */
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]

/** The zip is encrypted and the password is missing (`wrong` false) or wrong. */
export class ZipPasswordError extends Error {
  constructor(public readonly wrong: boolean) {
    super(wrong ? 'ZIP_PASSWORD_WRONG' : 'ZIP_PASSWORD_REQUIRED')
    this.name = 'ZipPasswordError'
  }
}

const CONTENT_MESSAGES = {
  'no-json': '這個 zip 檔裡沒有健康存摺 JSON 檔。',
  'many-json': '這個 zip 檔裡有多個 JSON 檔，請先解壓縮，再選擇要匯入的檔案。',
  unreadable: '無法讀取這個 zip 檔，請重新下載後再試。',
} as const

export class ZipContentError extends Error {
  constructor(public readonly reason: keyof typeof CONTENT_MESSAGES) {
    super(CONTENT_MESSAGES[reason])
    this.name = 'ZipContentError'
  }
}

export function isZipBytes(bytes: ArrayBuffer): boolean {
  const head = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, ZIP_MAGIC.length))
  return ZIP_MAGIC.every((byte, i) => head[i] === byte)
}

/**
 * Decrypts the zip's one JSON entry and returns its bytes for the normal
 * import. Throws ZipPasswordError when the password is missing or wrong, so
 * the caller can ask for it (again).
 */
export async function unlockZip(zipBytes: ArrayBuffer, password?: string): Promise<ArrayBuffer> {
  return withEntry(zipBytes, async (entry, zip) => {
    // ID numbers start with an upper-case letter; accept one typed in lower case.
    const candidates = password === undefined ? [undefined] : [...new Set([password.trim(), password.trim().toUpperCase()])]
    for (const candidate of candidates) {
      try {
        // checkCrc32: a damaged byte can still be valid JSON with a changed value.
        const bytes = await entry.getData(new zip.Uint8ArrayWriter(), { checkCrc32: true, ...(candidate === undefined ? {} : { password: candidate }) })
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
      } catch (error) {
        if (!isPasswordError(error, zip, Boolean(entry.encrypted))) throw new ZipContentError('unreadable')
      }
    }
    throw new ZipPasswordError(password !== undefined)
  })
}

type ZipModule = typeof import('@zip.js/zip.js')

function isPasswordError(error: unknown, zip: ZipModule, encrypted: boolean): boolean {
  const message = error instanceof Error ? error.message : ''
  if (message === zip.ERR_INVALID_PASSWORD || message === zip.ERR_ENCRYPTED) return true
  // ZipCrypto checks only one byte of the password, so 1 wrong password in 256
  // gets past it and then fails as garbled data: still a wrong password.
  return encrypted && [zip.ERR_INVALID_CRC32, zip.ERR_INVALID_COMPRESSED_DATA, zip.ERR_INVALID_AUTHENTICATION_CODE].includes(message)
}

async function withEntry<T>(zipBytes: ArrayBuffer, read: (entry: FileEntry, zip: ZipModule) => Promise<T>): Promise<T> {
  const zip = await import('@zip.js/zip.js')
  // Decrypt on this thread: zip.js's own workers are separate script files the
  // static export does not ship.
  zip.configure({ useWebWorkers: false })
  const reader = new zip.ZipReader(new zip.Uint8ArrayReader(new Uint8Array(zipBytes)))
  try {
    let entries: Entry[]
    try {
      entries = await reader.getEntries()
    } catch {
      throw new ZipContentError('unreadable')
    }
    const files = entries.filter((entry): entry is FileEntry => !entry.directory
      // macOS's Archive Utility adds __MACOSX/._name resource forks next to the real file.
      && !entry.filename.startsWith('__MACOSX/'))
    // A .json wins; a .txt counts only when there is no .json (a README.txt next to the data is not it).
    const json = files.filter((entry) => /\.json$/i.test(entry.filename))
    const importable = json.length > 0 ? json : files.filter((entry) => /\.txt$/i.test(entry.filename))
    if (importable.length === 0) throw new ZipContentError('no-json')
    if (importable.length > 1) throw new ZipContentError('many-json')
    return await read(importable[0], zip)
  } finally {
    await reader.close().catch(() => undefined)
  }
}
