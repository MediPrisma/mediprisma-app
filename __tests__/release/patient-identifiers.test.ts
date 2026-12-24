import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// This repository is public. A patient's national ID must not enter it, and
// neither may the first digits of one: a masked ID used as a fixture name or a
// "patient code" is still derived from a real person.
//
// The demo builders' leak gates cannot cover this. They compare one generated
// bundle with the tokens of its own source export, and the source is not in git.

const LETTER_VALUE = 'ABCDEFGHJKLMNPQRSTUVXYWZIO'

function hasValidChecksum(id: string): boolean {
  const letter = LETTER_VALUE.indexOf(id[0]) + 10
  const digits = [Math.floor(letter / 10), letter % 10, ...id.slice(1).split('').map(Number)]
  const weights = [1, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1]
  return digits.reduce((sum, digit, i) => sum + digit * weights[i], 0) % 10 === 0
}

/** A made-up masked ID counts up or repeats one digit after the sex / resident
 *  type digit: A12345XXXX, A123***789, B823***789, F800***001. */
function maskLooksMadeUp(digits: string, tail = ''): boolean {
  const tailMadeUp = '0123456789'.includes(tail) || /^(\d)\1*\d$/.test(tail)
  return tailMadeUp && prefixLooksMadeUp(digits)
}

function prefixLooksMadeUp(digits: string): boolean {
  return '123456789'.startsWith(digits) || (/^[89]/.test(digits) && '23456789'.startsWith(digits.slice(1)))
    || /^\d(\d)\1+$/.test(digits)
}

/** A made-up full ID mostly counts or repeats: A123456789, B200000001. */
function idLooksMadeUp(digits: string): boolean {
  let breaks = 0
  for (let i = 1; i < digits.length; i += 1) {
    if (Math.abs(Number(digits[i]) - Number(digits[i - 1])) > 1) breaks += 1
  }
  return breaks <= 2
}

const MASKED_ID = /(?<![A-Z0-9])[A-Z]([1289]\d{2,7})[X*○●]{2,}(\d*)/g
const FULL_ID = /(?<![A-Z0-9])[A-Z][1289]\d{8}(?![A-Z0-9])/g
// A bare prefix is only an ID when the line is about patients; elsewhere the
// same shape is an order code.
const BARE_PREFIX = /(?<![A-Z0-9])[A-Z]([1289]\d{4,7})(?![A-Z0-9])/g
const ABOUT_REAL_PATIENTS = /真實病[人患]|真病人|real patient|golden fixture/i

/** Full-width and lower-case forms count too, as in the lab report's identifier scan. */
function patientIdentifierKinds(raw: string): string[] {
  const line = raw.normalize('NFKC').toUpperCase()
  const kinds: string[] = []
  for (const [, digits, tail] of line.matchAll(MASKED_ID)) if (!maskLooksMadeUp(digits, tail)) kinds.push('masked national ID')
  for (const [id] of line.matchAll(FULL_ID)) if (hasValidChecksum(id) && !idLooksMadeUp(id.slice(1))) kinds.push('national ID')
  if (ABOUT_REAL_PATIENTS.test(line)) {
    for (const [, digits] of line.matchAll(BARE_PREFIX)) if (!prefixLooksMadeUp(digits)) kinds.push('patient code')
  }
  return kinds
}

describe('no patient identifiers in the repository', () => {
  // Joined at run time so this file does not contain what it forbids.
  const prefix = ['K1', '7395'].join('')

  it.each([
    [`fixtures/${prefix}XXXX.json`, 'masked national ID'],
    [`nhi-${['K1', '0108'].join('')}XXXX.json`, 'masked national ID'],
    [`${prefix.toLowerCase()}xxxx.bundle.json`, 'masked national ID'],
    ['K123' + 'XXX204', 'masked national ID'],
    [`真實病人 ${prefix.replace('K1', 'K8')}`, 'patient code'],
    [`identifier: ${prefix.slice(0, 4)}***204`, 'masked national ID'],
    [`4 位真實病人(${prefix} 稀疏)`, 'patient code'],
  ])('recognises %s', (line, kind) => {
    expect(patientIdentifierKinds(line)).toEqual([kind])
  })

  it('recognises a full national ID by its check digit', () => {
    const ids = Array.from({ length: 10 }, (_, last) => `${prefix}204${last}`)
    const fullWidth = (id: string) => id.replace(/./g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0))
    for (const form of [(id: string) => id, (id: string) => id.toLowerCase(), fullWidth]) {
      expect(ids.filter((id) => patientIdentifierKinds(`id ${form(id)}`).includes('national ID'))).toHaveLength(1)
    }
  })

  it.each(['A123456789', 'A12345XXXX', 'A123***789', `order ${prefix}`])('accepts %s', (line) => {
    expect(patientIdentifierKinds(line)).toEqual([])
  })

  it('finds none in tracked files', () => {
    const root = join(__dirname, '..', '..')
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      .split('\0')
      .filter(Boolean)
    const found: string[] = []
    const scanned = new Set<string>()
    for (const file of files) {
      let text: string
      try {
        text = readFileSync(join(root, file), 'utf8')
      } catch {
        continue // deleted in the working tree
      }
      if (text.includes('\0')) continue // binary
      scanned.add(file)
      text.split('\n').forEach((line, index) => {
        for (const kind of patientIdentifierKinds(line)) found.push(`${file}:${index + 1} (${kind})`)
      })
    }
    // Whatever the name: settings examples and scripts without an extension too.
    for (const file of ['.env.example', '.githooks/pre-commit', 'package.json']) expect(scanned).toContain(file)
    if (found.length > 0) {
      throw new Error(
        `Possible patient identifiers in a public repository (values not printed):\n  ${found.join('\n  ')}\n` +
        'Replace a patient code with a label such as "病人 A", and a fixture ID with a made-up one such as ' +
        'A123456789, A12345XXXX or A123***789. Keep real file names and codes in arguments or environment variables. ' +
        'If the value was already pushed, tell the owner: it is still in the Git history.',
      )
    }
  })
})
