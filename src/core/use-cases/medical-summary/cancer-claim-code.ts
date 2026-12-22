// Owner decision 2026-12-04: a cancer needs evidence besides its ICD (claim) code, and a model may
// ignore the prompt, so the app marks a code-only cancer itself. Evidence is a passage the model copies
// from a report or document, naming a malignancy without doubt or negation. Treatment is no test.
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
// Beside its organ or disease also "breast ca" (never "Ca 9.2", "CA 125") and a disease's own name.
const NAMED_MALIGNANCY = new RegExp(`${MALIGNANCY_WORD.source}|\\bca\\b(?!\\s*[-:=]?\\s*\\d)|\\b(?:NPC|DLBCL|NHL|AML|CML|CLL)\\b|lymphoma|myeloma|leuk[ae]+mia|淋巴瘤|骨髓瘤|白血病`, 'i')
const METASTASIS_WORD = /metasta|轉移/i
const BENIGN_WORD = /benign|良性/i
const SELF_NAMING_TERM = /oma$|[ae]mia$|癌|瘤|白血病/
const UNCERTAIN_PASSAGE =
  /\br\/o\b|rule[sd]? out|suspect|suspicious|possib|probabl|favou?r|cannot exclude|can't exclude|to exclude|differential|\bddx\b|\bno\b|\bnot\b|\bwithout\b|free of|negative for|benign|疑|排除|待查|(?:未|無|沒有|否認)[^，,]*(?:癌|瘤|惡性)|可能|良性|screening|篩檢|risk of|markers?\b|腫瘤(?:標記|指標)|family history|\b(?:FHx?|father|mother|brother|sister)\b|家族|父|母(?!細胞)|兄|弟|哥|姊|姐|妹/i
// One organ or disease each, by ICD category and by its words: a passage naming another one's cancer supports none here.
const SITES: [RegExp, RegExp][] = [[/^C3[34]/, /lung|bronch|pulmon|\bN?SCLC\b|肺/i], [/^C22(?!\.1)/, /liver|hepat|\bHCC\b|肝/i], [/^C6[45]/, /kidney|renal|\bRCC\b|腎/i],
  [/^C50/, /breast|乳/i], [/^C(1[89]|20)/, /colon|colorect|\brect|\bCRC\b|腸/i], [/^C21/, /\banus|\banal\b|肛/i], [/^C16/, /gastr|stomac|胃/i], [/^C25/, /pancre|胰/i], [/^C61/, /prosta|攝護腺|前列腺/i],
  [/^C6[5-8]/, /bladde|urothe|膀胱/i], [/^C56/, /ovar|卵巢/i], [/^C5[345]/, /cervi|uter|endometri(?!oid)|子宮/i], [/^C73/, /thyroi|甲狀腺/i], [/^C15/, /esopha|oesoph|食道/i],
  [/^C11/, /nasophar|\bNPC\b|鼻咽/i], [/^C8[1-8]/, /lymphoma|\b(?:DLBCL|NHL)\b|淋巴瘤/i], [/^C90/, /myeloma|骨髓瘤/i], [/^C9[1-5]/, /leuk[ae]+mia|\b(?:AML|CML|CLL)\b|白血病/i]]
// C77–C79 are the spread of another cancer, never the primary.
const isSpread = (cancer: CodedCancer) => /^C7[789]/.test(cancer.code)
// Doubt or negation about the disease coming back, spreading or remaining says nothing against the cancer itself.
const DOUBT = String.raw`(?:\br\/o|\brule[sd]? out|\bsuspect\w*|\bsuspicious|\bpossibl[ey]|\bprobabl[ey]|\bcannot exclude|\bto exclude|\bno|\bnot|\bwithout|\bfree of|\bnegative for)\b`
const GAP = String.raw`(?:\s+(?!(?:vs|versus|or|and|nor|with)\b)[\w'-]+){0,5}?`
const GAP_WITHOUT_CANCER = String.raw`(?:\s+(?!(?:vs|versus|or|and|nor|with|ca|HCC|RCC|NPC)\b)(?![\w-]*(?:cancer|carcinoma|malignan|tumou?r|neoplasm|oma\b))[\w'-]+){0,5}?`
const COURSE_DOUBTS = [
  // "no evidence of breast cancer recurrence": a recurrence implies the cancer.
  new RegExp(`${DOUBT}(?=${GAP}\\s+(?:recurren\\w*|relapse|residual|remission)\\b)`, 'gi'),
  new RegExp(`${DOUBT}${GAP_WITHOUT_CANCER}\\s+(?:metastas[ei]s|progression|invasion|spread|lymphadenopathy)\\b`, 'gi'),
  // "breast cancer s/p op with no interval change": what is absent follows the cancer already named.
  /(?<=\b(?:cancer|carcinoma|ca|HCC|RCC|NPC|lymphoma|myeloma|leuk[ae]+mia)\b.*)\b(?:no(?!\s+longer)|without)(?=\s+\w)/gi,
  /(?:未見|未發現|無|沒有|疑似?|排除|可能)(?:明顯|局部|遠端|有|淋巴結|\s)*(?:復發|轉移|殘留|惡化)/g,
]
// "lung metastasis", "metastasis to the ovary", 肺轉移: the organ a cancer went to, not the one it started in.
const SPREAD_ORGAN = /\b(?!cancer|carcinoma|tumou?r|HCC|RCC|NPC|ca\b)[a-z]+\s+metasta(?:sis|ses)\b|\bmetasta\w*\s+(?:to|in)\s+(?:the\s+)?(?:(?:left|right|both|bilateral)\s+)?[a-z]+|(?:肺|肝|骨|腦|卵巢|淋巴結?|腹膜)(?:部)?轉移/gi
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

const sitesOf = (cancer: CodedCancer) => SITES.filter(([codes, words]) => codes.test(cancer.code) || words.test(cancer.terms.join(' ')))
function names(raw: string, cancer: CodedCancer): boolean {
  if (BENIGN_WORD.test(raw)) return false
  const spread = isSpread(cancer)
  const text = spread ? raw : raw.replace(SPREAD_ORGAN, ' ')
  const lower = text.toLowerCase()
  const malignant = NAMED_MALIGNANCY.test(text) || (spread && METASTASIS_WORD.test(text))
  if (malignant && sitesOf(cancer).some(([, words]) => words.test(text))) return true
  const naming = cancer.terms.filter((term) => lower.includes(term))
  return naming.some((term) => SELF_NAMING_TERM.test(term)) || (naming.length > 0 && !cancer.selfNaming && malignant)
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
  const found = byCode.length > 0 ? byCode : cancers.filter((cancer) => names(row.label, cancer))
  // The spread listed with its primary needs no passage of its own.
  const primaries = found.filter((cancer) => !isSpread(cancer))
  return primaries.length > 0 ? primaries : found
}

/** The sentence of `text` that holds `quote`: a model can copy "multiple myeloma" out of "r/o multiple myeloma". */
function sentenceAround(text: string, quote: string): string {
  const at = text.indexOf(quote)
  if (at < 0) return quote
  const before = text.slice(0, at), after = text.slice(at + quote.length)
  const boundary = /[\n。]|\.\s/g
  let start = 0
  for (let match = boundary.exec(before); match; match = boundary.exec(before)) start = match.index + match[0].length
  // A quote copied with its full stop ends there, not after the next sentence.
  const end = /[.。]\s*$/.test(quote) ? 0 : after.search(/\n|。|\.\s|\.$/)
  return text.slice(start, end < 0 ? text.length : at + quote.length + end)
}

/** What the verified quotes say of a coded cancer: they state it, state only the cancer of
 *  another organ (two cancers, a spread, or an inexact code — not for the app to pick), or neither. */
export function quotedCancer(
  evidence: readonly DocumentEvidence[] | undefined,
  sourceOf: (sourceKey: string) => { resourceType?: string; text?: string } | undefined,
  cancer?: CodedCancer,
  otherCancers: readonly CodedCancer[] = [],
): { status: 'stated' | 'other-site' | 'none'; otherSites: RegExp[]; verified: boolean } {
  const ownSites = cancer ? sitesOf(cancer) : []
  const otherSites: RegExp[] = []
  let stated = false
  let verified = false
  for (const entry of evidence ?? []) {
    if (entry.verification !== 'exact' && entry.verification !== 'whitespace-restored') continue
    const source = sourceOf(entry.source)
    if (!EVIDENCE_TYPES.has(source?.resourceType ?? '')) continue
    verified = true
    for (const sentence of sentenceAround(source?.text ?? entry.quote, entry.quote).split(/[\n。]|\.\s/)) {
      let before = ''
      for (const raw of sentence.split(/[,，;；]/)) {
        const context = before
        before += ` ${raw}`
        const clause = COURSE_DOUBTS.reduce((text, doubt) => text.replace(doubt, ' '), raw)
        if (UNCERTAIN_PASSAGE.test(clause)) continue
        if (cancer && names(clause, cancer)) { stated = true; continue }
        const text = clause.replace(SPREAD_ORGAN, ' ')
        if (BENIGN_WORD.test(text) || !NAMED_MALIGNANCY.test(text)) continue
        const sitesIn = (part: string) => SITES.filter(([, words]) => words.test(part))
        // "Ovary, left, excision: carcinoma" names its organ ahead of the diagnosis.
        const own = sitesIn(text)
        const sites = own.length > 0 ? own : sitesIn(context)
        if (cancer && sites.length > 0 && !sites.some((site) => ownSites.includes(site))) {
          otherSites.push(...sites.map(([, words]) => words))
        } else if (!cancer?.selfNaming && MALIGNANCY_WORD.test(text) && !otherCancers.some((other) => names(text, other))) {
          // A malignancy of no other organ or coded cancer ("adenocarcinoma, Gleason 4+3").
          stated = true
        }
      }
    }
  }
  return { status: stated ? 'stated' : otherSites.length > 0 ? 'other-site' : 'none', otherSites, verified }
}

/** Whether a verified quote stands in a report or document, in a clause naming this malignancy without doubt. */
export function hasEstablishingQuote(...args: Parameters<typeof quotedCancer>): boolean {
  return quotedCancer(...args).status === 'stated'
}

export type CancerNote = 'claim-code' | 'site-differs' | 'check-report'
const NOTES: Record<CancerNote, [string, string]> = {
  'claim-code': ['claim code only, unconfirmed', '僅申報碼，未確認'],
  'site-differs': ['claim code and report name different cancers; check pathology', '申報碼與報告的癌別不同，請核對病理'],
  'check-report': ['unconfirmed; check the cited report', '未確認，請核對引用的報告'],
}
/** The note a cancer row's label carries, whichever of the app or the model wrote it. */
export const CANCER_NOTE = /\s*[（(]\s*((?:claim code only|claim code and report|unconfirmed; check|僅申報碼|申報碼與報告|未確認，請核對)[^）)]*)[）)]/i

/** The label with this note, replacing any it already carries; no note leaves the name alone. */
export function withCancerNote(label: string, note?: CancerNote): string {
  const name = label.replace(CANCER_NOTE, '').trim()
  if (!note) return name
  return /[一-鿿]/.test(name) ? `${name}（${NOTES[note][1]}）` : `${name} (${NOTES[note][0]})`
}
export const withClaimCodeMarker = (label: string) => withCancerNote(label, 'claim-code')

/** Drop the headline items naming a claim-code-only cancer, by its code's display or the marked row's words. */
export function removeClaimCodeOnlyCancers(
  headline: string,
  unconfirmed: readonly CodedCancer[],
  fallback: string,
  markedLabels: readonly string[] = [],
  established: readonly CodedCancer[] = [],
): string {
  const marked = [...unconfirmed, ...markedLabels.map((label) => {
    const terms = termsOf(label)
    return { code: '', terms, selfNaming: terms.some((term) => SELF_NAMING_TERM.test(term)) }
  })]
  const lead = /^(.*?\bwith\s+)/i.exec(headline)?.[1] ?? ''
  const chinese = /[一-鿿]/.test(headline.slice(lead.length))
  // "endometrial and ovarian cancer" is two cancers sharing one word.
  const body = headline.slice(lead.length).replace(/\b([a-z]+)\s+(?:and|&)\s+([a-z]+)\s+cancers?\b/gi, (all, first: string, second: string) =>
    [first, second].every((word) => SITES.some(([, words]) => words.test(word))) ? `${first} cancer, ${second} cancer` : all)
  const items = body.split(/\s*[,，、;；:：]\s*(?:and\s+)?|\s+and\s+/i)
    .map((item) => item.trim()).filter(Boolean)
  const kept = items.filter((item) =>
    established.some((cancer) => names(item, cancer)) || !marked.some((cancer) => names(item, cancer)))
  if (kept.length === items.length) return headline
  if (kept.length === 0) return fallback
  return lead + (chinese ? kept.join('、') : kept.length > 1
    ? `${kept.slice(0, -1).join(', ')}, and ${kept.at(-1)}`
    : kept[0])
}
