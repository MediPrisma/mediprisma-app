import {
  findDescriptionIdentifiers,
  findRowIdentifier,
  findStructuralIdentifier,
  isShortResultText,
} from '@/features/lab-data-report/utils/identifier-scan'
import { DESCRIPTION_VECTORS, RESULT_TEXT_VECTORS, ROW_VECTORS } from './identifier-scan-vectors'

describe('lab-data report identifier scan', () => {
  it.each(ROW_VECTORS)('row text %j → %s', (text, expected) => {
    expect(findRowIdentifier(text)).toBe(expected)
  })

  it.each(DESCRIPTION_VECTORS)('description %j → %j', (text, expected) => {
    expect([...findDescriptionIdentifiers(text)].sort()).toEqual([...expected].sort())
  })

  it.each(RESULT_TEXT_VECTORS)('result text %j is short: %s', (text, expected) => {
    expect(isShortResultText(text)).toBe(expected)
  })

  it('gives source rows and the reporter\'s note the same rules', () => {
    for (const text of ['0601160016', '病歷號 12345678', '0912345678', '生日 65/3/12']) {
      expect(findRowIdentifier(text)).not.toBeNull()
      expect(findDescriptionIdentifiers(text)).toContain(findRowIdentifier(text))
    }
  })

  // Same rule as the hospital Collector's structuralText (app version, codes).
  it.each([
    ['2026.12.10', null],
    ['0.12.13', null],
    ['2026-12-10', null],
    ['2026.12.10-12345678', 'long-number'],
    ['A123456789', 'national-id'],
  ])('structural text %j → %s', (text, expected) => {
    expect(findStructuralIdentifier(text)).toBe(expected)
  })
})
