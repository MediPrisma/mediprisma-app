import { verifyDocumentQuote } from '@/src/core/utils/document-evidence.utils'
import { verifyReportQuote } from '@/src/core/utils/report-quote.utils'

test('restores whitespace from one contiguous source span without rewriting clinical content', () => {
  const raw = 'Report:\nNo pneumonia.\n\nFollow up in 7 days.'
  expect(verifyDocumentQuote('No pneumonia. Follow up in 7 days.', raw)).toEqual({
    quote: 'No pneumonia.\n\nFollow up in 7 days.', verification: 'whitespace-restored',
  })
  expect(verifyDocumentQuote('No pneumonia.', raw).verification).toBe('exact')
})

test.each([
  ['Pneumonia present.', 'No pneumonia present.'],
  ['Potassium 6.0 mmol/L', 'Potassium 4.0 mmol/L'],
  ['Dose 5 mg', 'Dose 5 Mg'],
  ['first finding last finding', 'first finding; intervening negative statement; last finding'],
])('never repairs changed clinical facts or non-contiguous passages', (quote, raw) => {
  expect(verifyDocumentQuote(quote, raw)).toEqual({ quote, verification: 'not-found' })
})

test('missing source remains unverified', () => {
  expect(verifyDocumentQuote('A clinical excerpt')).toEqual({ quote: 'A clinical excerpt', verification: 'unavailable' })
})

test('exact excerpt status is not a semantic entailment or negation check', () => {
  // A deliberately misleading substring still exists verbatim. The UI must
  // never describe this check as validating the clinical assertion.
  expect(verifyDocumentQuote('pneumonia present.', 'No pneumonia present.').verification).toBe('exact')
})

test('a line break before a full stop is whitespace, not a different sentence', () => {
  const raw = 'Impression:\nSubchondral sclerosis at right SI joint\n.\nNo fracture.'
  expect(verifyDocumentQuote('Subchondral sclerosis at right SI joint.', raw)).toEqual({
    quote: 'Subchondral sclerosis at right SI joint\n.', verification: 'whitespace-restored',
  })
  // Words, numbers and negation still have to match exactly.
  expect(verifyDocumentQuote('Subchondral sclerosis at left SI joint.', raw).verification).toBe('not-found')
})

test('a full-width character quoted half-width is the same passage, shown as the source wrote it', () => {
  const raw = 'Follow　thyroid function showed hypothyroid, adjust Thyroxine dose 1-＞ 2PC QD.'
  expect(verifyDocumentQuote('Follow thyroid function showed hypothyroid, adjust Thyroxine dose 1-> 2PC QD.', raw)).toEqual({
    quote: raw, verification: 'whitespace-restored',
  })
  // Width is the only allowance: a changed dose or word is still not found.
  expect(verifyDocumentQuote('adjust Thyroxine dose 1-> 3PC QD.', raw).verification).toBe('not-found')
  expect(verifyDocumentQuote('ADJUST Thyroxine dose 1-> 2PC QD.', raw).verification).toBe('not-found')
})

describe('a line the hospital system cut at a fixed width', () => {
  const cut = (line: string, rest: string) => `Diagnosis:\n${line.padStart(110, ' ')}\n\n${rest}\nNext line`
  test.each([
    ['a word', 'Ovarian endometrioid type cancer FIGO IIIB, wide spreading, s/p optimal debulk', '  ing surgery', 'type cancer FIGO IIIB, wide spreading, s/p optimal debulking surgery'],
    ['a date', 's/p subtotal glossectomy and free flap reconstruction on 20', '23/06/16', 'free flap reconstruction on 2023/06/16'],
    ['a percentage', 'invasive ductal carcinoma pT1bN0, stage IA, ER 95%, HER2 negative. AR 95', '%, MIB-1 12%,', 'stage IA, ER 95%, HER2 negative. AR 95%, MIB-1 12%'],
    ['between two words', 's/p subtotal glossectomy and free flap', 'reconstruction', 'glossectomy and free flap reconstruction'],
  ])('is still found when it cuts %s, and shown as the source wrote it', (_, line, rest, quote) => {
    const raw = cut(line, rest)
    const found = verifyDocumentQuote(quote, raw, { hardWrap: true })
    expect(found.verification).toBe('whitespace-restored')
    expect(raw).toContain(found.quote)
  })

  test('is left to callers that read the cut: a report excerpt stays as strict as before', () => {
    const raw = cut('s/p optimal debulk', 'ing surgery')
    expect(verifyDocumentQuote('optimal debulking surgery', raw).verification).toBe('not-found')
    expect(verifyReportQuote('optimal debulking surgery', raw)).toBeNull()
  })

  test('joins nothing at a break of an ordinary, shorter line', () => {
    expect(verifyDocumentQuote('optimal debulking surgery', 'optimal debulk\ning surgery', { hardWrap: true }).verification).toBe('not-found')
    expect(verifyDocumentQuote('warfarin dose 510 mg', 'warfarin dose 5\n10 mg', { hardWrap: true }).verification).toBe('not-found')
  })

  test('still refuses a changed word, number or negation across the cut', () => {
    const raw = cut('No evidence of recurrence after left optimal debulk', 'ing surgery on 2017/12/7')
    for (const quote of ['after right optimal debulking surgery', 'optimal debulking surgery on 2017/12/8', 'Evidence of recurrence after left optimal debulking']) {
      expect(verifyDocumentQuote(quote, raw, { hardWrap: true }).verification).toBe('not-found')
    }
  })
})
