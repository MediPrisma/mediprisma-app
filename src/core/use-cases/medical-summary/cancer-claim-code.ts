// Owner decision 2026-12-04: a cancer diagnosis needs evidence besides its
// ICD code. NHI visit codes are claim codes — the 健康存摺 demo patient carries
// C90.00 on five visits and has no myeloma — so a cancer the record supports
// with codes alone is marked "claim code only, unconfirmed", never shown as a
// diagnosis. The prompt asks the model for the same marker; a model that
// ignores it (tvghbrain4 did, 2/2 runs) must not decide what the doctor reads.
//
// What counts as evidence is the model's to find and the app's to check: the
// row must carry a passage copied from a report or a document, the passage
// must really be there, and the sentence it stands in must name a malignancy
// in a clause that does not merely suspect it or set out to rule it out
// ("r/o HCC" confirms nothing; "adenocarcinoma, no perineural invasion" does).
// The app does not search reports for the cancer itself, and treatment is no
// test either — a cancer in remission has none (owner, same day).
import type { DocumentEvidence, SummarySourceCatalogEntry } from '@/src/core/entities/medical-summary.entity'

export interface CodedCancer {
  /** Dotted ICD-10 code as recorded, e.g. "C90.00". */
  code: string
  /** Lower-cased words that name this cancer (its site or its disease). */
  terms: string[]
  /** True when a term alone names a malignancy ("myeloma"); otherwise the
   *  term is a site ("prostate") and needs a malignancy word beside it. */
  selfNaming: boolean
}

const CANCER_CODE_LINE = /^(C\d{2}(?:\.[0-9A-Z]{1,4})?)(?: - (.+))?$/
const CANCER_CODE_IN_TEXT = /\bC\d{2}(?:\.[0-9A-Z]{1,4})?\b/g
const MALIGNANCY_WORD =
  /cancer|carcinoma|malignan|adenoca|sarcoma|lymphoma|leuk[ae]mia|myeloma|melanoma|neoplasm|tumou?r|blastoma|\b(?:HCC|RCC|NSCLC|SCLC|DLBCL|CLL|CML|AML)\b|癌|惡性|腫瘤|肉瘤|淋巴瘤|白血病|骨髓瘤/i
const BENIGN_WORD = /benign|良性/i
const SELF_NAMING_TERM = /oma$|[ae]mia$|癌|瘤|白血病/
const UNCERTAIN_PASSAGE =
  /\br\/o\b|rule[sd]? out|suspect|suspicious|possib|probabl|favou?r|cannot exclude|can't exclude|to exclude|differential|\bddx\b|\bno\b|\bnot\b|\bwithout\b|free of|negative for|疑|排除|待查|未見|無明顯|可能/i
const ENGLISH_STOP_WORDS = new Set([
  'malignant', 'neoplasm', 'neoplasms', 'unspecified', 'having', 'achieved', 'remission', 'relapse',
  'overlapping', 'sites', 'site', 'part', 'parts', 'other', 'primary', 'secondary', 'multiple',
  'right', 'left', 'bilateral', 'with', 'without', 'specified', 'female', 'male', 'organ', 'organs',
  'upper', 'lower', 'lobe', 'quadrant', 'cell', 'type', 'body', 'main', 'area', 'wall',
])
const CHINESE_NOISE = /惡性腫瘤|未明示|未達到緩解|已達到緩解|復發|其他|部位|特定|左側|右側|雙側|[，,。（）()\s]/g
const EVIDENCE_TYPES = new Set(['DiagnosticReport', 'DocumentReference', 'Composition'])

function termsOf(display: string): string[] {
  const english = (display.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((word) => !ENGLISH_STOP_WORDS.has(word))
  // "prostate" must also meet "prostatic": compare on the stem.
  const stems = english.map((word) => (SELF_NAMING_TERM.test(word) ? word : word.slice(0, 6)))
  const chinese = display.split(/[，,]/, 1)[0].replace(CHINESE_NOISE, '')
  return [...new Set([...stems, ...(/[一-鿿]{2,}/.test(chinese) ? [chinese] : [])])]
}

/** Cancer codes (C00–C96) recorded on visits and conditions, with the words
 *  their own displays name them by. */
export function codedCancers(catalog: readonly SummarySourceCatalogEntry[]): CodedCancer[] {
  const displays = new Map<string, Set<string>>()
  for (const entry of catalog) {
    if (entry.resourceType !== 'Encounter' && entry.resourceType !== 'Condition') continue
    for (const line of (entry.getContentText?.() ?? '').split(/\n␞\n|\n/)) {
      const match = CANCER_CODE_LINE.exec(line.trim())
      if (!match || Number(match[1].slice(1, 3)) > 96) continue
      const set = displays.get(match[1]) ?? new Set<string>()
      // A code recorded without a display is still matched by a row citing it.
      if (match[2]) set.add(match[2])
      displays.set(match[1], set)
    }
  }
  return [...displays].map(([code, names]) => {
    const terms = [...new Set([...names].flatMap(termsOf))]
    return { code, terms, selfNaming: terms.some((term) => SELF_NAMING_TERM.test(term)) }
  })
}

function names(text: string, cancer: CodedCancer): boolean {
  const lower = text.toLowerCase()
  const naming = cancer.terms.filter((term) => lower.includes(term))
  if (naming.length === 0) return false
  return naming.some((term) => SELF_NAMING_TERM.test(term)) || (!cancer.selfNaming && MALIGNANCY_WORD.test(text))
}

/** The coded cancers a problem row is about: the ones whose code it cites,
 *  else the ones its label names. */
export function cancersOfRow(
  row: { label: string; basis?: string },
  cancers: readonly CodedCancer[],
): CodedCancer[] {
  if (cancers.length === 0) return []
  const cited = new Set(`${row.label} ${row.basis ?? ''}`.match(CANCER_CODE_IN_TEXT) ?? [])
  const byCode = cancers.filter((cancer) => cited.has(cancer.code))
  if (byCode.length > 0) return byCode
  // "Benign prostate tumor" beside a C61 code is not that cancer.
  return BENIGN_WORD.test(row.label) ? [] : cancers.filter((cancer) => names(row.label, cancer))
}

/** The sentence of `text` that holds `quote`: a model can copy "multiple
 *  myeloma" out of "r/o multiple myeloma". */
function sentenceAround(text: string, quote: string): string {
  const at = text.indexOf(quote)
  if (at < 0) return quote
  const before = text.slice(0, at), after = text.slice(at + quote.length)
  const boundary = /[\n。]|\.\s/g
  let start = 0
  for (let match = boundary.exec(before); match; match = boundary.exec(before)) start = match.index + match[0].length
  const end = after.search(/\n|。|\.\s|\.$/)
  return text.slice(start, end < 0 ? text.length : at + quote.length + end)
}

/** Whether a row's quotes establish `cancer`: one of them really stands in a
 *  report or a document, in a sentence with a clause that names a malignancy
 *  (this cancer, when the row is about several) without doubt or negation.
 *  `evidence` is already verified against the source; `sourceOf` gives a
 *  source key's record type and text. */
export function hasEstablishingQuote(
  evidence: readonly DocumentEvidence[] | undefined,
  sourceOf: (sourceKey: string) => { resourceType?: string; text?: string } | undefined,
  cancer?: CodedCancer,
): boolean {
  return (evidence ?? []).some((entry) => {
    if (entry.verification !== 'exact' && entry.verification !== 'whitespace-restored') return false
    const source = sourceOf(entry.source)
    if (!EVIDENCE_TYPES.has(source?.resourceType ?? '')) return false
    return sentenceAround(source?.text ?? entry.quote, entry.quote)
      .split(/[,，;；]/)
      .some((clause) => (cancer ? names(clause, cancer) : MALIGNANCY_WORD.test(clause)) && !UNCERTAIN_PASSAGE.test(clause))
  })
}

const LABEL_MARKER = /claim code only|僅申報碼/i

/** The marker the prompt asks the model for, written by the app when the
 *  model left it out; in the label's own language. */
export function withClaimCodeMarker(label: string): string {
  if (LABEL_MARKER.test(label)) return label
  return /[一-鿿]/.test(label)
    ? `${label.trim()}（僅申報碼，未確認）`
    : `${label.trim()} (claim code only, unconfirmed)`
}

/** Drop the headline items that name a claim-code-only cancer. */
export function removeClaimCodeOnlyCancers(
  headline: string,
  unconfirmed: readonly CodedCancer[],
  fallback: string,
): string {
  if (unconfirmed.length === 0 || !unconfirmed.some((cancer) => names(headline, cancer))) return headline
  const lead = /^(.*?\bwith\s+)/i.exec(headline)?.[1] ?? ''
  const chinese = /[一-鿿]/.test(headline.slice(lead.length))
  const kept = headline.slice(lead.length)
    .split(/\s*[,，、;；:：]\s*(?:and\s+)?|\s+and\s+/i)
    .map((item) => item.trim())
    .filter((item) => item && !unconfirmed.some((cancer) => names(item, cancer)))
  if (kept.length === 0) return fallback
  return lead + (chinese ? kept.join('、') : kept.length > 1
    ? `${kept.slice(0, -1).join(', ')}, and ${kept.at(-1)}`
    : kept[0])
}
