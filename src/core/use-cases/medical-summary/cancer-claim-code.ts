// Owner decision 2026-12-04: a cancer needs evidence besides its ICD code (NHI
// visit codes are claim codes), and a model may ignore the prompt, so the app
// marks a code-only cancer itself. Evidence is a passage the model copies from a
// report or document: really there, naming a malignancy in a clause without
// doubt or negation ("r/o HCC" confirms nothing). Treatment is no test.
import type { DocumentEvidence, SummarySourceCatalogEntry } from '@/src/core/entities/medical-summary.entity'

export interface CodedCancer {
  code: string
  /** Lower-cased words that name this cancer: its site or its disease. */
  terms: string[]
  /** A term alone names a malignancy ("myeloma"); else it is a site ("prostate"). */
  selfNaming: boolean
}

const CANCER_CODE_LINE = /^(C\d{2}(?:\.[0-9A-Z]{1,4})?)(?: - (.+))?$/
const CANCER_CODE_IN_TEXT = /\bC\d{2}(?:\.[0-9A-Z]{1,4})?\b/g
// Words for a malignancy of any site; "myeloma" or "lymphoma" name their own disease.
const MALIGNANCY_WORD = /cancer|carcinoma|malignan|adenoca|neoplasm|tumou?r|\b(?:HCC|RCC|NSCLC|SCLC)\b|癌|惡性|腫瘤/i
const BENIGN_WORD = /benign|良性/i
const SELF_NAMING_TERM = /oma$|[ae]mia$|癌|瘤|白血病/
const UNCERTAIN_PASSAGE =
  /\br\/o\b|rule[sd]? out|suspect|suspicious|possib|probabl|favou?r|cannot exclude|can't exclude|to exclude|differential|\bddx\b|\bno\b|\bnot\b|\bwithout\b|free of|negative for|benign|疑|排除|待查|未見|無明顯|可能|良性/i
const ENGLISH_STOP_WORDS = new Set([
  'malignant', 'neoplasm', 'neoplasms', 'carcinoma', 'adenocarcinoma', 'unspecified', 'having', 'achieved', 'remission', 'relapse',
  'overlapping', 'sites', 'site', 'part', 'parts', 'other', 'primary', 'secondary', 'multiple',
  'right', 'left', 'bilateral', 'with', 'without', 'specified', 'female', 'male', 'organ', 'organs',
  'upper', 'lower', 'lobe', 'quadrant', 'cell', 'type', 'body', 'main', 'area', 'wall', 'cancer', 'cancers', 'tumor', 'tumour', 'metastatic', 'metastasis', 'stage', 'history', 'status', 'post',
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
  if (naming.length === 0 || BENIGN_WORD.test(text)) return false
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
  return byCode.length > 0 ? byCode : cancers.filter((cancer) => names(row.label, cancer))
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

/** Whether a verified quote stands in a report or document, in a sentence with a
 *  clause naming a malignancy (this cancer, for a row about several) without doubt. */
export function hasEstablishingQuote(
  evidence: readonly DocumentEvidence[] | undefined,
  sourceOf: (sourceKey: string) => { resourceType?: string; text?: string } | undefined,
  cancer?: CodedCancer,
  otherCancers: readonly CodedCancer[] = [],
): boolean {
  // This cancer, or a malignancy that is no other coded one ("adenocarcinoma, Gleason 4+3").
  const supports = (clause: string) => (cancer && names(clause, cancer)) ||
    (!cancer?.selfNaming && MALIGNANCY_WORD.test(clause) && !otherCancers.some((other) => names(clause, other)))
  return (evidence ?? []).some((entry) => {
    if (entry.verification !== 'exact' && entry.verification !== 'whitespace-restored') return false
    const source = sourceOf(entry.source)
    if (!EVIDENCE_TYPES.has(source?.resourceType ?? '')) return false
    return sentenceAround(source?.text ?? entry.quote, entry.quote)
      .split(/[,，;；]/)
      .some((clause) => supports(clause) && !UNCERTAIN_PASSAGE.test(clause))
  })
}

const LABEL_MARKER = /claim code only|僅申報碼/i

/** A row label and the marker it carries, apart: the card shows the marker as a
 *  note under the name, not as part of the name. */
export function splitClaimCodeMarker(label: string): { name: string; note?: string } {
  const marker = /\s*[（(]\s*((?:claim code only|僅申報碼)[^）)]*)[）)]/i.exec(label)
  if (!marker) return { name: label }
  return { name: (label.slice(0, marker.index) + label.slice(marker.index + marker[0].length)).trim(), note: marker[1].trim() }
}

/** The prompt's marker, written by the app when the model left it out. */
export function withClaimCodeMarker(label: string): string {
  if (LABEL_MARKER.test(label)) return label
  return /[一-鿿]/.test(label)
    ? `${label.trim()}（僅申報碼，未確認）`
    : `${label.trim()} (claim code only, unconfirmed)`
}

/** Drop the headline items naming a claim-code-only cancer: by its code's display,
 *  or by the marked row's own words (the display may be missing or in Chinese). */
export function removeClaimCodeOnlyCancers(
  headline: string,
  unconfirmed: readonly CodedCancer[],
  fallback: string,
  markedLabels: readonly string[] = [],
): string {
  const marked = [...unconfirmed, ...markedLabels.map((label) => {
    const terms = termsOf(label)
    return { code: '', terms, selfNaming: terms.some((term) => SELF_NAMING_TERM.test(term)) }
  })]
  const lead = /^(.*?\bwith\s+)/i.exec(headline)?.[1] ?? ''
  const chinese = /[一-鿿]/.test(headline.slice(lead.length))
  const items = headline.slice(lead.length).split(/\s*[,，、;；:：]\s*(?:and\s+)?|\s+and\s+/i)
    .map((item) => item.trim()).filter(Boolean)
  const kept = items.filter((item) => !marked.some((cancer) => names(item, cancer)))
  if (kept.length === items.length) return headline
  if (kept.length === 0) return fallback
  return lead + (chinese ? kept.join('、') : kept.length > 1
    ? `${kept.slice(0, -1).join(', ')}, and ${kept.at(-1)}`
    : kept[0])
}
