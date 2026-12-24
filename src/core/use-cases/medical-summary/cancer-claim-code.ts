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
// Beside its organ or disease also "breast ca" (never "Ca 9.2", "CA 125"), "SCC of left tonsil" (never "SCC Ag", "SCC 1.2") and a disease's own name.
// Papillary thyroid carcinoma, not the biliary puncture or its drain ("s/p PTC", "PTC drainage", "cholangiography (PTC)").
const THYROID_PTC = '(?<!s\\/p\\s*|\\()\\bPTC\\b(?!\\s*(?:\\)|catheter|drain|tube|stent))'
const NAMED_MALIGNANCY = new RegExp(`${MALIGNANCY_WORD.source}|\\bca\\b(?!\\s*[-:=]?\\s*\\d)|\\bSCC\\b(?!\\s*[-:=(]?\\s*[<>≤≥]?=?\\s*(?:\\d|ag\\b|antigen))|${THYROID_PTC}|\\b(?:NPC|DLBCL|NHL|AML|CML|CLL)\\b|gleason|lymphoma|myeloma|melanoma|paraganglioma|pheochromocytoma|leuk[ae]+mia|黑色素瘤|嗜鉻細胞瘤|淋巴瘤|骨髓瘤|白血病`, 'i')
// A tumour alone is no cancer yet: "Right adrenal tumor, suspect pheochromocytoma". One with a spread or a malignant kind is.
const TUMOUR_WORD = /(?:tumou?rs?|neoplasms?)\b|腫瘤/gi
const MALIGNANT_KIND = /malignan|惡性|(?:germ cell|neuroendocrine|stromal|carcinoid|wilms)\s+tumou?r/i
const SPREAD_WORD = /[Mm]etasta|METASTA|轉移|\b[Mm]ets\b/
const METASTASIS_WORD = /metasta|轉移/i
const BENIGN_WORD = /benign|良性/i
const SELF_NAMING_TERM = /oma$|[ae]mia$|癌|瘤|白血病/
const UNCERTAIN_PASSAGE =
  /\br\/o\b|rule[sd]? out|suspect|suspicious|possib|probabl|favou?r|(?:can ?not|can['’]t|could not|unable to) (?:be )?(?:\w+ly )?(?:be )?(?:excluded?|ruled? out)|to exclude|differential|\bddx\b|\bno\b|\bnot\b|\bwithout\b|free of|negative for|benign|疑|排除|待查|(?:未|無|沒有|否認)[^，,]*(?:癌|瘤|惡性)|可能|良性|screening|篩檢|risk of|markers?\b|腫瘤(?:標記|指標)|family history|\b(?:FHx?|father|mother|brother|sister)\b|家族|父|母(?!細胞)|兄|弟|哥|姊|姐|妹/i
// One organ or disease each, by ICD category and by its words: a passage naming another one's cancer supports none here.
type Site = [codes: RegExp, words: RegExp]
// Words several sites share; a clause that also names one of them is about that one.
const SHARED_SITES: Site[] = [[/^C6[5-8]/, /urothe|尿路上皮/i], [/^C9[1-5]/, /leuk[ae]+mia|白血病/i],
  [/^C(22\.1|23|24)/, /biliary (?:tract )?(?:cancer|carcinoma|adenoca)|膽道(?:癌|惡性)/i]]
const SITES: Site[] = [[/^C3[34]/, /lung|bronch|pulmon|\bN?SCLC\b|肺/i], [/^C22(?!\.1)/, /liver|hepat(?!ic\s+(?:cholangio|bile))|\bHCC\b|肝(?![內外門]?部?膽)/i], [/^C6[45]/, /kidney|\brenal|\bRCC\b|腎(?!上腺)/i],
  [/^C50/, /breast|乳/i], [/^C(1[89]|20)/, /colon|colorect|\brect|\bCRC\b|(?<![小指])腸/i], [/^C17/, /duoden|jejun|small bowel|十二指腸|小腸/i], [/^C(22\.1|24(?!\.1))/, /cholangio|bile duct|膽管/i], [/^C23/, /gall\s?bl|膽囊/i], [/^C24\.1/, /ampull|壺腹/i], [/^C21/, /\banus|\banal\b|肛/i], [/^C16/, /gastr|stomac|胃/i], [/^C25/, /pancre|胰/i], [/^C61/, /prosta|gleason|攝護腺|前列腺/i],
  [/^C66/, /\bureter|\bUTUC\b|輸尿管/i], [/^C67/, /(?<!gall\s?)bladde|膀胱/i], [/^C56/, /ovar|卵巢/i], [/^C53/, /cervi|子宮頸/i], [/^C5[45]/, /uter(?:us|ine)(?!\s+cervi)|endometri(?!\s?o)|\bEM\s+ca\b|子宮(?!頸|內膜\s?異位)/i], [/^C73/, new RegExp(`thyroi|${THYROID_PTC}|甲狀腺`, 'i')], [/^C15/, /esopha|oesoph|食道/i],
  [/^C11/, /nasophar|\bNPC\b|鼻咽/i], [/^C8[1-8]/, /lymphoma|\b(?:DLBCL|NHL)\b|淋巴瘤/i], [/^C90/, /myeloma|骨髓瘤/i], [/^C43/, /(?<!\b(?:eye|ocular|uveal|choroidal|conjunctival)\s(?:malignant\s)?)melanoma|(?<![眼膜][部]?)黑色素瘤/i], [/^C92\.[0456A]/, /acute myelo|\bAML\b|急性骨髓/i],
  [/^C92\.[12]/, /chronic myelo|\bCML\b|慢性骨髓/i], [/^C91\.0/, /acute lympho|急性淋巴/i], [/^C91\.1/, /chronic lympho|\bCLL\b|慢性淋巴/i], ...SHARED_SITES]
// Organs the table above leaves out, read only beside the malignancy ("brain MRI", "oral chemotherapy" name no cancer).
const OTHER_PRIMARIES: Site[] = [[/^C0[0-6]/, /\boral|mouth|tongue|\blips?\b|gingiv|\bgums?\b|bucca|palat|口腔|舌|唇|齦|頰|顎/i], [/^C0[78]/, /parotid|salivary|唾液|腮腺/i], [/^C(01|02\.4|05\.[12]|09|10)/, /tonsil|orophar|扁桃|口咽/i], [/^C1[23]/, /hypophar|pyriform|piriform|下咽|梨狀/i],
  [/^C3[01]/, /nasal|sinus|鼻/i], [/^C32/, /laryn|glotti|vocal|喉/i], [/^C37/, /thym(?!r)|胸腺/i], [/^C3[78]/, /mediastin|縱膈|縱隔/i], [/^C(38|45)/, /pleura|胸膜/i], [/^C4[346]/, /\bskin|cutaneous|basal cell|皮膚/i], [/^C4[58]/, /peritone|腹膜/i], [/^C51/, /vulv|外陰/i], [/^C52/, /vagin|陰道/i], [/^C57/, /fallopian|\btubal|輸卵管/i],
  [/^C60/, /peni[sl]|陰莖/i], [/^C62/, /testi|睪丸/i], [/^C(37|38|48|56|62|71|75)/, /germ cell|生殖細胞/i], [/^C68\.0/, /urethr|(?<!輸)尿道/i], [/^C69/, /\beye(?!lid)|ocular|orbit|uvea|choroidal|conjunctiv|眼(?!瞼|皮)|脈絡膜|葡萄膜/i], [/^C7[0125]/, /brain|cerebr|cerebell|腦/i], [/^C74/, /adrenal|pheochromocytoma|腎上腺|嗜鉻細胞瘤/i], [/^C75\.4/, /carotid|頸動脈體/i], [/^C75/, /pituit|parathyr|腦下垂體|副甲狀腺/i]]
// C77–C79 are the spread of another cancer, never the primary.
const isSpread = (cancer: CodedCancer) => /^C7[789]/.test(cancer.code)
const DOUBT = String.raw`(?:\br\/o|\brule[sd]? out|\bsuspect\w*|\bsuspicious|\bpossibl[ey]|\bprobabl[ey]|\bcannot exclude|\bto exclude|\bno|\bnot|\bwithout|\bfree of|\bnegative for)\b`
const NOT_ORGAN = String.raw`(?!(?:cancer|carcinoma|tumou?r|HCC|RCC|NPC|ca|with|from|and|or|no|the|of)\b)`
const ORGANS = String.raw`(?:the\s+)?(?:(?:left|right|both|bilateral)\s+)?${NOT_ORGAN}[a-z]+(?:\s*(?:and|&|\/)\s*${NOT_ORGAN}[a-z]+)*`
// "with brain, liver and bone metastases" is one list, not three clauses.
const SPREAD_LIST = new RegExp(String.raw`\bwith\s+(?:${NOT_ORGAN}[a-z]+\s*,\s*)+(?:and\s+)?${NOT_ORGAN}[a-z]+(?:\s+and\s+${NOT_ORGAN}[a-z]+)?\s+(?:metasta|mets?\b)`, 'gi')
const clausesOf = (sentence: string) => sentence.replace(SPREAD_LIST, (list) => list.replace(/\s*,\s*(?:and\s+)?/g, ' and '))
  .split(/[,，;；]/).flatMap((part) => part.split(LATER_DOUBT))
// The organ a cancer went to, not the one it started in: "metastasis to the lung", "lung mets", "ovarian involvement", 肺轉移.
const NOT_CANCER_NEXT = String.raw`\b(?!\s+(?:(?!and\b)[\w-]+\s+){0,2}?(?:cancer|carcinoma|adenoca\w*|tumou?r|ca)\b)`
const SPREAD_ORGAN = new RegExp(String.raw`\b(?:(?:metasta\w*|mets?|invasion|extension)\s+(?:to|in|into|of)|invading|involving|involvement\s+of)\s+${ORGANS}${NOT_CANCER_NEXT}|\bmetastatic\s+${ORGANS}\s+(?:nodules?|lesions?|disease)\b|\b${ORGANS}\s+(?:metasta(?:sis|ses)|mets?|involvement|invasion|extension)\b|(?:肺|肝|骨|腦|卵巢|淋巴結?|腹膜)(?:部)?(?:轉移|侵犯)`, 'gi')
// "no evidence of breast cancer recurrence": doubt about a recurrence says nothing against the cancer, it implies it.
const RECURRENCE_DOUBTS = [
  new RegExp(String.raw`${DOUBT}(?=(?:\s+(?!(?:vs|versus|or|and|nor|with)\b)[\w'-]+){0,5}?\s+(?:recurren\w*|relapse|residual|remission)\b)`, 'gi'),
  /(?:未見|未發現|無|沒有|疑似?|排除|可能)(?:明顯|局部|遠端|有|\s)*(?:復發|轉移|殘留|惡化)/g,
]
// "Breast cancer | with no lung nodules": what a later no / without / r/o speaks of is a statement of its own.
const LATER_DOUBT = /(?=\b(?:with\s+|and\s+)?(?:no(?!\s+longer)|without|r\/o|rule out)\s+\w)|(?=\b(?:with|and)\s+(?:suspect\w*|suspicious|possible|probable)\b)/i
const ENGLISH_STOP_WORDS = new Set([
  'malignant', 'neoplasm', 'neoplasms', 'carcinoma', 'adenocarcinoma', 'unspecified', 'having', 'achieved', 'remission', 'relapse',
  'overlapping', 'sites', 'site', 'part', 'parts', 'other', 'primary', 'secondary', 'multiple', 'right', 'left', 'bilateral', 'with',
  'without', 'specified', 'female', 'male', 'organ', 'organs', 'upper', 'lower', 'lobe', 'quadrant', 'cell', 'type', 'body', 'main', 'area', 'wall', 'cancer', 'cancers', 'tumor', 'tumour', 'metastatic', 'metastasis', 'stage', 'history', 'status', 'post',
])
const CHINESE_NOISE = /惡性腫瘤|未明示|未達到緩解|已達到緩解|復發|其他|部位|特定|左側|右側|雙側|[，,。（）()\s]/g
// A visit note prints the claim's own diagnoses, "C73   Malignant neoplasm of thyroid gland" and "193   CA OF THYROID": the code again, no evidence.
const CLAIM_LINE = /^\s*(?:C\d[\dA-Z](?:\.[\dA-Z]{1,4})?[ \t]+|(?:[A-TV-Z]\d[\dA-Z](?:\.[\dA-Z]{1,4})?|\d{3}(?:\.\d{1,2})?)(?:\s{2,}|\t))[A-Z\u4e00-\u9fff]/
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

/** By its code; by its display's words only for a code no organ of the table has ("肝外膽管" is no liver). */
const sitesOf = (cancer: CodedCancer) => {
  const byCode = SITES.filter(([codes]) => codes.test(cancer.code))
  return byCode.some((site) => !SHARED_SITES.includes(site)) ? byCode : SITES.filter((site) => byCode.includes(site) || site[1].test(cancer.terms.join(' ')))
}
/** The clause as it bears on a primary cancer: without the organs it spread to, nor a kidney's AML (angiomyolipoma). */
const aboutPrimary = (text: string) => (/angiomyolip|kidney|\brenal\b|腎/i.test(text) ? text.replace(/\bAML\b|angiomyolipomas?/gi, ' ') : text).replace(SPREAD_ORGAN, ' ')
function besideMalignancy(words: RegExp, text: string): boolean {
  const own = words.source
  const malignancy = NAMED_MALIGNANCY.source
  return new RegExp(String.raw`(?:${own})[\w-]*(?:\s*(?:and|&|\/)\s*[\w-]+)?(?:\s+(?!(?:with|and|or|from|post|after)\b|s\/p)[\w-]+){0,3}?\s+(?:${malignancy})|(?:${own})[一-鿿]{0,4}(?:癌|惡性|瘤)|(?:${malignancy})\w*\s+(?:of|in)\s+(?:[\w-]+\s+){0,2}?(?:${own})`, 'i').test(text) ||
    (text.match(new RegExp(own, 'gi')) ?? []).some((word) => NAMED_MALIGNANCY.test(word))
}
/** Joined to its own malignancy, beside the cancer of another organ: "lung cancer and thymic cancer", never "brain MRI for lung cancer" or "lung cancer and thymic tumor". */
const namesItsOwn = (words: RegExp, text: string) => new RegExp(String.raw`(?:${words.source})[\w-]*\s+(?:(?:malignant|invasive|squamous|basal|epithelial|cell)\s+){0,3}(?:${NAMED_MALIGNANCY.source})|(?:${words.source})[一-鿿]{0,2}(?:癌|惡性|瘤)|(?:${NAMED_MALIGNANCY.source})\w*\s+of\s+(?:(?:the|left|right|soft|hard)\s+){0,2}(?:${words.source})`, 'i').test(text.replace(TUMOUR_WORD, ' '))
/** The sites whose cancer a clause names. Of several, those beside the malignancy: "breast cancer s/p RT with lung fibrosis" is breast. */
function sitesNamed(text: string): Site[] {
  const found = SITES.filter(([, words]) => words.test(text))
  const beside = found.length < 2 ? found : found.filter(([, words]) => besideMalignancy(words, text))
  const sites = beside.length > 0 ? beside : found
  const specific = sites.filter((site) => !SHARED_SITES.includes(site))
  return specific.length > 0 ? specific : sites
}
/** The organs or diseases whose cancer a label or a headline item names, "HCC" included. */
const cancerSites = (label: string) => {
  const text = aboutPrimary(label)
  if (!NAMED_MALIGNANCY.test(text)) return []
  const sites = sitesNamed(text)
  return sites.length > 0 ? sites : otherPrimaries(text)
}
const UNKNOWN_PRIMARY = /unknown (?:primary|origin)|\bCUP\b|原發(?:部位)?不明/i
// "Liver core needle biopsy showed": the organ a sample came from, never "lung cancer s/p resection".
const SAMPLED = String.raw`\b\w*(?:biops|excis|resect|ectom|aspirat|cytolog)\w*|\bFNAC?\b`
const SAMPLED_ORGAN = new RegExp(String.raw`(?:(?!(?!tumou?rs?\b|neoplasms?\b)(?:${NAMED_MALIGNANCY.source})|metasta|showed)\b[a-z][\w-]*\s+){0,4}(?:${SAMPLED})(?:\s+(?:of|from)\s+(?:the\s+)?${ORGANS})?|(?:(?![癌瘤])[一-鿿]){1,6}(?:切片|切除)`, 'gi')
/** A specimen's diagnosis is of a cancer that began there: one called metastatic nowhere, or named ahead of "with metastatic carcinoma in 2 nodes". */
const beganInSpecimen = (text: string) => {
  const diagnosis = METASTASIS_WORD.test(text) ? text.split(/(?<!compatible |consistent )\bwith\b|\b(?:and|plus)\b|合併|併/i)[0] : text
  return NAMED_MALIGNANCY.test(diagnosis) && !METASTASIS_WORD.test(diagnosis)
}
const SPECIMEN = /biops|excis|resect|ectomy|aspirat|cytolog|\bFNAC?\b|切片|切除/i
/** "Liver tumor, biopsy:" heads a sample; "adenocarcinoma, metastatic": the comma parts the diagnosis from its own word. */
const SAMPLED_TUMOUR = new RegExp(String.raw`(\b${ORGANS})\s+tumou?r(?=,\s*(?:[\w-]+\s+){0,3}(?:${SAMPLED}))`, 'gi')
const TRAILING_METASTATIC = /,\s*(?=metasta\w* ?\w{0,3}\s*(?:[,;.)]|$)|(?:compatible|consistent) with metasta)/gi
/** The organs the app's table leaves out whose cancer a clause names: "Laryngeal cancer", or "Skin, biopsy: carcinoma". */
function otherPrimaries(text: string, context = ''): Site[] {
  const beside = [...OTHER_PRIMARIES, SHARED_SITES[2]].filter(([, words]) => besideMalignancy(words, text))
  return beside.length > 0 || METASTASIS_WORD.test(text) || !SPECIMEN.test(`${context} ${text}`) ? beside : OTHER_PRIMARIES.filter(([, words]) => context.trim().search(words) === 0)
}
/** A malignancy named with no organ says nothing of the coded one when its primary is unknown, when only the organ
 *  it spread to is given, or when its cell type belongs to the ovary and the uterus. */
const otherOrigin = (clause: string, cancer?: CodedCancer) => UNKNOWN_PRIMARY.test(clause) ||
  (cancer !== undefined && clause.search(SPREAD_ORGAN) >= 0) || (/endometrio/i.test(clause) && !/^C5[3-7]/.test(cancer?.code ?? ''))
function names(raw: string, cancer: CodedCancer): boolean {
  if (BENIGN_WORD.test(raw)) return false
  const own = sitesOf(cancer)
  if (isSpread(cancer)) {
    const places = raw.match(SPREAD_ORGAN) ?? (METASTASIS_WORD.test(raw) || MALIGNANCY_WORD.test(raw) ? [raw] : [])
    return places.some((place) => own.some(([, words]) => words.test(place)) || cancer.terms.some((term) => place.toLowerCase().includes(term)))
  }
  const text = aboutPrimary(raw)
  const malignant = NAMED_MALIGNANCY.test(text)
  const sites = malignant ? sitesNamed(text) : []
  if (sites.length > 0 && own.length > 0) return sites.some((site) => own.includes(site))
  if (malignant && otherPrimaries(text).some(([codes, words]) => codes.test(cancer.code) && (sites.length === 0 || namesItsOwn(words, text)))) return true
  const naming = cancer.terms.filter((term) => text.toLowerCase().includes(term))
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
  const spread = cancer !== undefined && isSpread(cancer)
  const otherSites: RegExp[] = []
  let stated = false
  let verified = false

  /** What a sentence says, clause by clause. */
  const readSentence = (sentence: string, heading: string) => {
    let before = heading
    const unknown = UNKNOWN_PRIMARY.test(sentence)
    const said = { named: false, specimen: false, sampled: false, unknown, metastatic: METASTASIS_WORD.test(sentence), unnamed: false, doubt: false, elsewhere: unknown, spreadTo: (sentence.match(SPREAD_ORGAN) ?? []).join(' '), others: [] as RegExp[] }
    const clauses = clausesOf(sentence.replace(SAMPLED_TUMOUR, '$1').replace(TRAILING_METASTATIC, ' '))
    const withoutRecurrence = (clause: string) => RECURRENCE_DOUBTS.reduce((rest, doubt) => rest.replace(doubt, ' '), clause)
    const certain = clauses.map(withoutRecurrence).filter((clause) => !UNCERTAIN_PASSAGE.test(clause)).join(', ')
    if (sentence.search(TUMOUR_WORD) >= 0 && !MALIGNANT_KIND.test(certain) && !NAMED_MALIGNANCY.test(certain.replace(TUMOUR_WORD, ' ')) &&
      !clauses.some((clause) => SPREAD_WORD.test(clause) && !UNCERTAIN_PASSAGE.test(clause))) {
      said.doubt = clauses.some((clause) => UNCERTAIN_PASSAGE.test(withoutRecurrence(clause)))
      return said
    }
    for (const clause of clauses) {
      const context = before
      before += ` ${clause}`
      const text = aboutPrimary(withoutRecurrence(clause))
      if (UNCERTAIN_PASSAGE.test(spread ? clause : text)) {
        said.doubt = true
        continue
      }
      if (clause.search(SPREAD_ORGAN) >= 0) said.elsewhere = true
      // The sample's organ is where a metastatic cancer went: below, only what the clause names besides it counts.
      const sampledOnly = !spread && SPECIMEN.test(`${context} ${text}`) && (unknown || (METASTASIS_WORD.test(text) && !beganInSpecimen(text)))
      const besides = text.replace(SAMPLED_ORGAN, ' ')
      if (sampledOnly && sitesNamed(besides).length === 0 && sitesNamed(`${context} ${text}`).length > 0) {
        if (NAMED_MALIGNANCY.test(text)) {
          said.elsewhere = true
          if (cancer && names(`${context} ${text}`, cancer)) said.sampled = true
        }
        said.spreadTo += ` ${context} ${text}`
        continue
      }
      if (cancer && names(spread ? clause : sampledOnly ? besides : text, cancer)) {
        // Named only by where the sample came from, it is stated by a diagnosis that began there.
        if (spread || names(besides, cancer)) said.named = true
        else said.specimen = true
        if (!spread) said.others.push(...sitesNamed(sampledOnly ? besides : text).filter((site) => !ownSites.includes(site)).map(([, words]) => words))
        continue
      }
      if (spread || BENIGN_WORD.test(text) || !NAMED_MALIGNANCY.test(text)) continue
      // "Ovary, left, excision: carcinoma" names its organ ahead of the diagnosis.
      const own = sitesNamed(sampledOnly ? besides : text)
      const sites = own.length > 0 ? own : sitesNamed(context)
      const primaries = sites.length > 0 ? [] : otherPrimaries(sampledOnly ? besides : text, context)
      if (cancer && sites.length > 0 && !sites.some((site) => ownSites.includes(site))) {
        said.others.push(...sites.map(([, words]) => words))
      } else if (sites.length > 0 && SPECIMEN.test(`${context} ${text}`)) {
        // "Lung, right upper lobe, lobectomy: adenocarcinoma" names the organ it began in; "Lung, biopsy: metastatic
        // adenocarcinoma" only where it was taken from.
        if (unknown || !beganInSpecimen(text)) said.elsewhere = true
        else said.specimen = true
      } else if (cancer && primaries.length > 0 && !unknown) {
        if (primaries.some(([codes]) => codes.test(cancer.code))) said.named = true
        else said.others.push(...primaries.map(([, words]) => words))
      } else if (otherOrigin(clause, cancer)) {
        said.elsewhere = true
      } else if (!cancer?.selfNaming && MALIGNANCY_WORD.test(text) && !otherCancers.some((other) => names(text, other))) {
        // A malignancy of no other organ or coded cancer ("adenocarcinoma, Gleason 4+3").
        said.unnamed = true
      }
    }
    return said
  }

  for (const entry of evidence ?? []) {
    if (entry.verification !== 'exact' && entry.verification !== 'whitespace-restored') continue
    const source = sourceOf(entry.source)
    if (!EVIDENCE_TYPES.has(source?.resourceType ?? '')) continue
    verified = true
    // "Adenocarcinoma, brain metastases": where it went, in any clause of the passage, leaves the primary unsaid.
    let unnamed = false, elsewhere = false, heading = ''
    // A line cut at a fixed width can cut any word here, and only one reading of the cut has it whole:
    // what either reading finds counts, for the cancer ("adenoc|arcinoma") and against it ("negat|ive", "metastatic|rectal").
    const full = source?.text ?? entry.quote, at = full.indexOf(entry.quote), marked = markHardWraps(full)
    for (const sentence of sentenceAround(marked, at < 0 ? entry.quote : marked.slice(at, at + entry.quote.length)).split(/[\n。]|\.\s/)) {
      if (CLAIM_LINE.test(sentence)) continue
      const readings = readHardWraps(sentence).map((text) => readSentence(text, heading))
      // A specimen on a line of its own heads the diagnosis below it.
      const plain = readHardWraps(sentence)[0]
      if (plain.trim()) heading = SPECIMEN.test(plain) && !NAMED_MALIGNANCY.test(plain) ? `${plain}, ` : ''
      // "Liver, biopsy: meta|static adenocarcinoma": the reading that misses the word does not make it a liver primary.
      const specimen = !readings.some((said) => said.unknown || (said.metastatic && !said.specimen && !readings.every((other) => other.metastatic)))
      // "Liver biop|sy showed metastatic adenocarcinoma": nor does the reading that misses the biopsy.
      const sampled = readings.some((said) => said.sampled && !said.named)
      const holds = (said: (typeof readings)[number]) => (said.named && !sampled) || (specimen && said.specimen)
      if (readings.some(holds) && readings.every((said) => holds(said) || !said.doubt)) stated = true
      if (readings.some((said) => said.unnamed) && readings.every((said) => said.unnamed || (!said.doubt && said.others.length === 0))) unnamed = true
      if (readings.some((said) => said.elsewhere)) elsewhere = true
      // An organ one reading takes for the cancer's own is none when the other reads it as where the cancer went.
      if (readings.every((said) => said.others.length > 0 || !said.doubt)) otherSites.push(...readings.flatMap((said) => said.others)
        .filter((words) => readings.every((said) => said.others.includes(words) || !words.test(said.spreadTo))))
    }
    if (unnamed && !elsewhere) stated = true
  }
  return { status: stated ? 'stated' : otherSites.length > 0 ? 'other-site' : 'none', otherSites, verified }
}

/** The row is named for an organ that neither its codes nor its report give: a model wrote "Endometrial cancer"
 *  over a report of an ovarian endometrioid carcinoma. */
export function namesAnotherOrgan(label: string, cancers: readonly CodedCancer[], otherSites: readonly RegExp[]): boolean {
  const own = [...cancers.flatMap(sitesOf), ...OTHER_PRIMARIES.filter(([codes]) => cancers.some((cancer) => codes.test(cancer.code)))]
  if (own.length === 0 || cancers.some(isSpread) || own.every((site) => SHARED_SITES.includes(site))) return false
  const named = cancerSites(label)
  return named.length > 0 && !named.some((site) => own.includes(site) || otherSites.includes(site[1]))
}

/** Whether a verified quote stands in a report or document, in a clause naming this malignancy without doubt. */
export function hasEstablishingQuote(...args: Parameters<typeof quotedCancer>): boolean {
  return quotedCancer(...args).status === 'stated'
}

// The app picks this line, not the model, so naming the cancer is not enough ("Family history:\nThyroid cancer", "Rule out:"):
// its own stage or treatment follows, in the same clause or opening the next ("adenocarcinoma of lung, LLL, pT2aN0"),
// or its pathology is given ("s/p tumor excision, pathology: DLBCL"), not that of another disease ("thyroid cancer, CKD stage 3", "thyroid cancer and CAD s/p PCI").
const STAGED_OR_TREATED = /\b[cyp]{0,2}T[0-4](?:is|mi|[a-d])?\s*,?\s*N[0-3x]|\bstage\s+(?:[0-4]|I{1,3}V?|IV)|\bs\/p\b|status post|post treatment|\bgleason\b|術後/i
const FAMILY = /family|familial|\bF\/?Hx?\b|\b(?:father|mother|parent|brother|sister|sibling|son|daughter|aunt|uncle|cousin|husband|wife|grand\w+)s?\b|家族|[父母兄弟姊姐妹]|兒子|女兒/i
// A heading alone on its line rules out what stands below it, to the next such heading ("Mother: HTN" is none).
const HEADING = /^[^:：]{1,40}[:：]\s*$/
const HEADS_NO_DIAGNOSIS = new RegExp(`${FAMILY.source}|rule out|r\\/o|suspect|疑似|待排除`, 'i')

const SIDE_OR_LOBE = /^\s*(?:[LR][UML]L|left|right|lt|rt|bilateral)\b[^,]{0,12}$/i
function stagedOrTreated(sentence: string, cancer: CodedCancer): boolean {
  return sentence.split(/[;；]/).some((item) => {
    const clauses = item.split(/[,，]/), at = clauses.findIndex((clause) => names(clause, cancer))
    if (at < 0 || /[?？]|\(\s*-\s*\)/.test(clauses[at])) return false
    if (names(/^\s*\(?patholog\w*\s*[:：](.+)/i.exec(clauses[at])?.[1] ?? '', cancer)) return true
    const own = clauses[at].search(STAGED_OR_TREATED)
    if (own >= 0) return !/\band\b|[&、]|合併/i.test(clauses[at].slice(0, own))
    const next = clauses.slice(at + 1).find((clause) => !SIDE_OR_LOBE.test(clause))
    return next !== undefined && next.trim().search(STAGED_OR_TREATED) === 0
  })
}

/** A row can cite its documents and return no passage that is there: the first sentence of them that states this cancer with its stage or treatment. */
export function citedPassage(
  sourceKeys: readonly string[],
  sourceOf: Parameters<typeof quotedCancer>[1],
  cancer: CodedCancer,
  otherCancers: readonly CodedCancer[] = [],
): DocumentEvidence | undefined {
  for (const source of sourceKeys) {
    const { resourceType, text = '' } = sourceOf(source) ?? {}
    if (!EVIDENCE_TYPES.has(resourceType ?? '')) continue
    let ruledOut = false
    for (const line of text.split('\n')) {
      if (HEADING.test(line)) ruledOut = HEADS_NO_DIAGNOSIS.test(line)
      if (ruledOut || FAMILY.test(line) || CLAIM_LINE.test(line)) continue
      for (const sentence of line.split(/(?<=[a-z)]{2}\.)\s|。/)) {
        const passage: DocumentEvidence = { source, quote: sentence.trim(), verification: 'exact' }
        if (stagedOrTreated(sentence, cancer) &&
          hasEstablishingQuote([passage], sourceOf, cancer, otherCancers)) return passage
      }
    }
  }
  return undefined
}

export type CancerNote = 'claim-code' | 'site-differs' | 'name-differs' | 'check-report'
const NOTES: Record<CancerNote, [string, string]> = {
  'claim-code': ['claim code only, unconfirmed', '僅申報碼，未確認'],
  'site-differs': ['claim code and report name different cancers; check pathology', '申報碼與報告的癌別不同，請核對病理'],
  'name-differs': ['claim code and report name another cancer; check pathology', '申報碼與報告是另一種癌，請核對病理'],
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
  const markedSites = markedLabels.flatMap(cancerSites)
  const kept = items.filter((item) => established.some((cancer) => names(item, cancer)) ||
    !(marked.some((cancer) => names(item, cancer)) || cancerSites(item).some((site) => markedSites.includes(site))))
  if (kept.length === items.length) return headline
  if (kept.length === 0) return fallback
  return lead + (chinese ? kept.join('、') : kept.length > 1
    ? `${kept.slice(0, -1).join(', ')}, and ${kept.at(-1)}`
    : kept[0])
}
