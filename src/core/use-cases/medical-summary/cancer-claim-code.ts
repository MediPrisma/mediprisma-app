// Owner decision 2026-12-04: a cancer needs evidence besides its ICD (claim) code, and a model may
// ignore the prompt, so the app marks a code-only cancer itself. Evidence is a passage the model copies
// from a report or document, naming a malignancy without doubt or negation. Treatment is no test.
import type { DocumentEvidence, SummarySourceCatalogEntry } from '@/src/core/entities/medical-summary.entity'
import { markHardWraps, readHardWraps } from '@/src/core/utils/document-evidence.utils'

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
  /\br\/o\b|rule[sd]? out|suspect|suspicious|possib|probabl|favou?r|cannot exclude|can't exclude|to exclude|differential|\bddx\b|\bno\b|\bnot\b|\bwithout\b|free of|negative for|benign|疑|排除|待查|(?:未|無|沒有|否認)[^，,]*(?:癌|瘤|惡性)|可能|良性|family history|\b(?:FHx?|father|mother|brother|sister)\b|家族|父|母(?!細胞)|兄|弟|哥|姊|姐|妹/i
// One organ each, by ICD category and by its words: a passage naming another organ's cancer supports none here.
const SITES: [RegExp, RegExp][] = [[/^C3[34]/, /lung|bronch|pulmon|\bN?SCLC\b|肺/i], [/^C22(?!\.1)/, /liver|hepat|\bHCC\b|肝/i], [/^C6[45]/, /kidney|renal|\bRCC\b|腎/i],
  [/^C50/, /breast|乳/i], [/^C(1[89]|20)/, /colon|colorect|\brect|\bCRC\b|腸/i], [/^C21/, /\banus|\banal\b|肛/i], [/^C16/, /gastr|stomac|胃/i], [/^C25/, /pancre|胰/i], [/^C61/, /prosta|攝護腺|前列腺/i],
  [/^C67/, /bladde|urothe|膀胱/i], [/^C56/, /ovar|卵巢/i], [/^C5[345]/, /cervi|uter|endome|子宮/i], [/^C73/, /thyroi|甲狀腺/i], [/^C15/, /esopha|oesoph|食道/i]]
const ENGLISH_STOP_WORDS = new Set([
  'malignant', 'neoplasm', 'neoplasms', 'carcinoma', 'adenocarcinoma', 'unspecified', 'having', 'achieved', 'remission', 'relapse',
  'overlapping', 'sites', 'site', 'part', 'parts', 'other', 'primary', 'secondary', 'multiple', 'right', 'left', 'bilateral', 'with',
  'without', 'specified', 'female', 'male', 'organ', 'organs', 'upper', 'lower', 'lobe', 'quadrant', 'cell', 'type', 'body', 'main', 'area', 'wall', 'cancer', 'cancers', 'tumor', 'tumour', 'metastatic', 'metastasis', 'stage', 'history', 'status', 'post',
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

const siteOf = (cancer: CodedCancer) => SITES.find(([codes, words]) => codes.test(cancer.code) || words.test(cancer.terms.join(' ')))
function names(text: string, cancer: CodedCancer): boolean {
  const lower = text.toLowerCase()
  const naming = cancer.terms.filter((term) => lower.includes(term))
  if (BENIGN_WORD.test(text)) return false
  if (naming.length === 0) return MALIGNANCY_WORD.test(text) && (siteOf(cancer)?.[1].test(text) ?? false)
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

/** The sentence of `text` that holds `quote`: a model can copy "multiple myeloma" out of "r/o multiple myeloma". */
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

/** Whether a verified quote stands in a report or document, in a clause naming this malignancy without doubt. */
export function hasEstablishingQuote(
  evidence: readonly DocumentEvidence[] | undefined,
  sourceOf: (sourceKey: string) => { resourceType?: string; text?: string } | undefined,
  cancer?: CodedCancer,
  otherCancers: readonly CodedCancer[] = [],
): boolean {
  // This cancer, or a malignancy of no other organ or coded cancer ("adenocarcinoma, Gleason 4+3").
  const ownSite = cancer && siteOf(cancer)
  const named = (clause: string) => cancer !== undefined && names(clause, cancer)
  const unnamed = (clause: string) => !cancer?.selfNaming && MALIGNANCY_WORD.test(clause)
  const another = (clause: string) => otherCancers.some((other) => names(clause, other)) ||
    (cancer !== undefined && SITES.some((site) => site !== ownSite && site[1].test(clause)))
  return (evidence ?? []).some((entry) => {
    if (entry.verification !== 'exact' && entry.verification !== 'whitespace-restored') return false
    const source = sourceOf(entry.source)
    if (!EVIDENCE_TYPES.has(source?.resourceType ?? '')) return false
    // A line cut at a fixed width can cut any word here, and only one reading of the cut has it whole:
    // what either reading finds counts, for the cancer ("adenoc|arcinoma") and against it ("negat|ive", "metastatic|rectal").
    const text = source?.text ?? entry.quote, at = text.indexOf(entry.quote), marked = markHardWraps(text)
    return sentenceAround(marked, at < 0 ? entry.quote : marked.slice(at, at + entry.quote.length))
      .split(/[,，;；]/).map(readHardWraps)
      .some((readings) => (readings.some(named) || (readings.some(unnamed) && !readings.some(another))) && !readings.some((clause) => UNCERTAIN_PASSAGE.test(clause)))
  })
}

/** The prompt's marker, written by the app when the model left it out. */
export function withClaimCodeMarker(label: string): string {
  if (/claim code only|僅申報碼/i.test(label)) return label
  return /[一-鿿]/.test(label) ? `${label.trim()}（僅申報碼，未確認）` : `${label.trim()} (claim code only, unconfirmed)`
}

/** Drop the headline items naming a claim-code-only cancer, by its code's display or the marked row's words. */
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
