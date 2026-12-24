/** Source-excerpt verification, not semantic verification of a clinical claim. */
export type DocumentQuoteVerification = 'exact' | 'whitespace-restored' | 'not-found' | 'unavailable'

// A Chinese character carries roughly a word of meaning, so a genuine
// verbatim clinical phrase can be much shorter than a Latin one (e.g.
// 「疑似肺炎」). Very short Latin fragments still match too easily by accident.
const HAN = /[㐀-鿿]/g
function minimumQuoteLength(quote: string): number {
  return (quote.match(HAN)?.length ?? 0) >= 4 ? 4 : 8
}

/** A full-width ASCII form (Ａ, １, ＞, （) is the same character at another
 *  width. Taiwanese clinical text mixes both, and a model copying a passage
 *  writes it half-width ("1-＞ 2PC QD" quoted as "1-> 2PC QD"). Case, digits
 *  and every other character stay as they are. */
function halfWidth(char: string): string {
  const code = char.charCodeAt(0)
  return code >= 0xff01 && code <= 0xff5e ? String.fromCharCode(code - 0xfee0) : char
}

/** A hospital system that wraps its text at a fixed width (臺北榮總 discharge summaries: about 110 columns) cuts through a word
 *  or a date: "debulk\ning", "20\n23/06/16". Which of the two a break was, a space or nothing, cannot be told
 *  from the text, so a break ending a line this long matches either. A finished sentence is no cut, nor is a next line that
 *  opens with a bullet, a bracket or a list number ("●", "(2)", "2.", "b)", "B:") or starts a sentence ("No evidence");
 *  a number or letter with nothing after it on its line is what a cut left ("cance\nr."). */
const HARD_WRAP_COLUMNS = 100
const WRAP = '\u0000'
const columns = (line: string) => [...line].reduce((width, char) => width + (char.charCodeAt(0) > 0xff ? 2 : 1), 0)
function isHardWrap(text: string, start: number, end: number): boolean {
  return text.slice(start, end).includes('\n') && /[^\s.。:：;；]/.test(text[start - 1] ?? '') &&
    /^(?!(?:\d{1,2}|[A-Za-z]|[ivxIVX]{1,4}|[一二三四五六七八九十])(?:[)、）．:：]|\.(?!\d))[^\S\n]*\S|\p{Lu}\p{Ll})[\p{L}\p{Nd}/,，、;；)）%]/u.test(text.slice(end, end + 12)) &&
    columns(text.slice(text.lastIndexOf('\n', start - 1) + 1, start)) >= HARD_WRAP_COLUMNS
}

/** The text with every such break blanked by a same-length filler, so offsets still hold. */
export const markHardWraps = (text: string): string =>
  text.replace(/\s+/g, (space, at: number) => (isHardWrap(text, at, at + space.length) ? WRAP.repeat(space.length) : space))
/** Both readings of marked text: each break a space, and each break nothing. */
export const readHardWraps = (marked: string): string[] =>
  marked.includes(WRAP) ? [marked.replace(/\0+/g, ' '), marked.replace(/\0+/g, '')] : [marked]

/** `hardWrap` accepts a passage through such a break. Only for a caller that reads the passage with readHardWraps:
 *  as shown, its "negat\nive for" is no longer a negation. */
export function verifyDocumentQuote(quote: string, sourceText?: string, { hardWrap = false } = {}): {
  quote: string
  verification: DocumentQuoteVerification
} {
  if (!sourceText) return { quote, verification: 'unavailable' }
  if (quote.trim().length < minimumQuoteLength(quote)) return { quote, verification: 'not-found' }
  if (sourceText.includes(quote)) return { quote, verification: 'exact' }
  // Only whitespace and character width may differ. Do not fuzzy-match,
  // translate, case-fold units, remove negation, change numbers, or join
  // non-contiguous passages. A line cut at a fixed width may have
  // cut a word (isHardWrap). Whitespace before closing punctuation counts as
  // absent on both sides: reports break a line before a sentence's full stop
  // ("SI joint\n."), which a quote of that sentence writes as "SI joint.".
  // The returned quote is always the source's own span.
  const target = [...quote].map(halfWidth).join('')
    .replace(/\s+/g, ' ').replace(/ (?=[.,;:)\]])/g, '').trim()
  const chars: string[] = [], starts: number[] = [], ends: number[] = []
  for (let i = 0; i < sourceText.length;) {
    const start = i
    if (/\s/.test(sourceText[i])) {
      while (i < sourceText.length && /\s/.test(sourceText[i])) i++
      if (i < sourceText.length && /[.,;:)\]]/.test(halfWidth(sourceText[i]))) continue
      chars.push(hardWrap && isHardWrap(sourceText, start, i) ? WRAP : ' ')
    } else chars.push(halfWidth(sourceText[i++]))
    starts.push(start); ends.push(i)
  }
  const source = chars.join('')
  let index = source.replaceAll(WRAP, ' ').indexOf(target)
  let length = target.length
  if (index < 0 && source.includes(WRAP)) {
    const pattern = [...target].map((char) => (char === ' ' ? `[ ${WRAP}]` : char.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&'))).join(`${WRAP}?`)
    const match = new RegExp(pattern).exec(source)
    if (match) { index = match.index; length = match[0].length }
  }
  if (index < 0) return { quote, verification: 'not-found' }
  return {
    quote: sourceText.slice(starts[index], ends[index + length - 1]),
    verification: 'whitespace-restored',
  }
}
