// A cancer the record supports with codes alone is marked, never asserted
// (owner, 2026-12-04). The evidence is a passage the MODEL copies from a
// report or a document; the app only checks that the passage is really there
// and does not merely suspect the cancer.
import {
  GenerateMedicalSummaryUseCase,
  buildSourceCatalog,
} from '@/src/core/use-cases/medical-summary/generate-medical-summary.use-case'
import {
  cancersOfRow,
  codedCancers,
  hasEstablishingQuote,
  removeClaimCodeOnlyCancers,
  withClaimCodeMarker,
} from '@/src/core/use-cases/medical-summary/cancer-claim-code'
import { verifyDocumentQuote } from '@/src/core/utils/document-evidence.utils'

const useCase = new GenerateMedicalSummaryUseCase()
const icd = (code: string, display: string) => ({ coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code, display }] })
const visit = (id: string, day: string, ...codes: ReturnType<typeof icd>[]) => ({
  id, period: { start: `${day}T09:00:00+08:00` }, serviceProvider: { display: '示範醫院' }, reasonCode: codes,
})
const report = (id: string, conclusion: string) => ({
  id, code: { text: 'Bone marrow biopsy' }, effectiveDateTime: '2026-05-01', conclusion, performer: [{ display: '示範醫院' }],
})
const input = (reports: ReturnType<typeof report>[]) => ({
  encounters: [
    visit('enc-1', '2026-06-01', icd('J18.9', 'Pneumonia, unspecified organism'), icd('C90.00', 'Multiple myeloma not having achieved remission'), icd('C90.00', '多發性骨髓瘤，未達到緩解')),
    visit('enc-2', '2026-07-01', icd('N40.0', 'Benign prostatic hyperplasia'), icd('C61', 'Malignant neoplasm of prostate')),
  ],
  medications: [], procedures: [], diagnosticReports: reports, observations: [],
})
const empty = useCase.createEmptyAiResult()
const keyOf = (catalog: ReturnType<typeof buildSourceCatalog>, resourceId: string) =>
  catalog.find((entry) => entry.resourceId === resourceId)!.key

function finalize(reports: ReturnType<typeof report>[], evidence?: (reportKey: string) => Array<{ source: string; quote: string }>, cites = false, basis = '1 visit, C90.00') {
  const data = input(reports)
  const catalog = buildSourceCatalog(data as never)
  const myelomaVisit = keyOf(catalog, 'enc-1')
  const reportKey = reports[0] ? keyOf(catalog, reports[0].id) : ''
  return useCase.finalizeResult({
    ...empty,
    headline: '70M with multiple myeloma (not in remission), CKD stage 3b, history of prostate cancer, and BPH',
    problems: [
      {
        label: 'Multiple myeloma, not in remission', basis, kind: 'diagnosis',
        basisSources: cites ? [myelomaVisit, reportKey] : [myelomaVisit], metric: 'Hb 12 g/dL', metricSources: reportKey ? [reportKey] : [],
        ...(evidence ? { documentEvidence: evidence(reportKey) } : {}),
      },
      { label: 'BPH', basis: '1 visit, N40.0', kind: 'diagnosis', basisSources: [keyOf(catalog, 'enc-2')] },
    ],
  } as never, catalog, { clinicalData: data as never, locale: 'en' })
}

describe('cancer known only from its codes', () => {
  it('reads the coded cancers and the words that name them from the visits', () => {
    const cancers = codedCancers(buildSourceCatalog(input([]) as never))
    expect(cancers.map((cancer) => cancer.code).sort()).toEqual(['C61', 'C90.00'])
    expect(cancersOfRow({ label: 'Prostate cancer' }, cancers).map((cancer) => cancer.code)).toEqual(['C61'])
    expect(cancersOfRow({ label: 'Anything', basis: '5 visits, C90.00' }, cancers).map((cancer) => cancer.code)).toEqual(['C90.00'])
    // A benign condition of the same organ is not the cancer.
    expect(cancersOfRow({ label: 'Benign prostatic hyperplasia', basis: '3 visits, N40.0' }, cancers)).toEqual([])
  })

  it('marks the row, drops its metric and takes it out of the headline when no passage supports it', () => {
    const result = finalize([])
    expect(result.problems[0].label).toBe('Multiple myeloma, not in remission (claim code only, unconfirmed)')
    expect(result.problems[0].metric).toBeUndefined()
    expect(result.problems[1].label).toBe('BPH')
    expect(result.headline).toBe('70M with CKD stage 3b, and BPH')
  })

  it('does not accept a passage that only suspects the cancer ("r/o")', () => {
    const result = finalize(
      [report('rep-1', 'Anemia, r/o multiple myeloma. Suggest SPEP.')],
      (key) => [{ source: key, quote: 'Anemia, r/o multiple myeloma.' }],
    )
    expect(result.problems[0].label).toMatch(/claim code only, unconfirmed/)
    expect(result.headline).not.toMatch(/myeloma/i)
  })

  it('does not accept a passage the report does not contain', () => {
    const result = finalize(
      [report('rep-1', 'Normocellular marrow.')],
      (key) => [{ source: key, quote: 'Plasma cell myeloma, kappa type.' }],
    )
    expect(result.problems[0].label).toMatch(/claim code only, unconfirmed/)
  })

  // 臺北榮總 discharge summaries are cut at a fixed width, through words: the model quotes the word whole.
  it('accepts a passage whose word the hospital system cut at the end of its line', () => {
    const line = '1. Multiple myeloma IgG kappa type, ISS stage II, with compression fracture of the T12 vertebral body, s/p vertebropl'
    const result = finalize(
      [report('rep-1', `Diagnosis:\n${line}\n\nasty on 2026/04/07\n2. Hypertension`)],
      (key) => [{ source: key, quote: `${line.slice(3)}asty on 2026/04/07` }],
    )
    expect(result.problems[0].label).toBe('Multiple myeloma, not in remission')
    expect(result.headline).toMatch(/multiple myeloma/)
  })

  // The same cut through a word of doubt must not turn "negative for myeloma" into evidence of myeloma.
  const LEAD = 'Bone marrow examination performed for evaluation of persistent anemia and elevated serum protein was'
  it.each([
    ['negat', 'ive for multiple myeloma', 'negative for multiple myeloma'],
    ['with', 'out multiple myeloma', 'without multiple myeloma'],
    ['susp', 'icious for multiple myeloma', 'suspicious for multiple myeloma'],
    ['negative for multiple mye', 'loma', 'negative for multiple myeloma'],
    ['negative for', 'multiple myeloma', 'multiple myeloma'],
    ['negat', 'ive for multiple myeloma', 'multiple myeloma'],
  ])('does not accept a doubt cut at the end of its line: %s | %s, quoted "%s"', (before, after, quote) => {
    const result = finalize([report('rep-1', `${LEAD.padEnd(105)} ${before}\n\n${after}.`)], (key) => [{ source: key, quote }])
    expect(result.problems[0].label).toMatch(/claim code only, unconfirmed/)
    expect(result.headline).not.toMatch(/myeloma/i)
  })

  it.each([
    ['C61 - Malignant neoplasm of prostate', 'Adenocarcinoma of grade group 2', true],
    ['C61 - Malignant neoplasm of prostate', 'Prostatic adenocarcinoma after radical prostatectomy', true],
    ['C61 - Malignant neoplasm of prostate', 'previously diagnosed metastatic rectal cancer', false],
    ['C61 - Malignant neoplasm of prostate', 'Prostate cancer s/p operation on 2023/06/16', true],
    ['C61 - 攝護腺惡性腫瘤', '病理報告為攝護腺癌且已手術', true],
    ['C61 - 攝護腺惡性腫瘤', '切片未見攝護腺癌細胞', false],
    ['C61 - Malignant neoplasm of prostate', 'biopsy was negative for prostate cancer', false],
    ['C61 - Malignant neoplasm of prostate', 'prostate cancer cannot exclude', false],
    ['C50.912 - Malignant neoplasm of left breast', 'Breast invasive ductal carcinoma s/p lumpectomy', true],
    ['C50.912 - Malignant neoplasm of left breast', 'without evidence of breast cancer', false],
    ['C34.10 - Malignant neoplasm of upper lobe bronchus or lung', 'Benign lung tumor', false],
    ['C90.00 - Multiple myeloma', 'Multiple myeloma of IgG kappa type', true],
    ['C90.00 - Multiple myeloma', 'suspicious for multiple myeloma', false],
  ])('reads %s | "%s" the same wherever its line is cut', (code, sentence, expected) => {
    const [cancer] = codedCancers([{ resourceType: 'Encounter', getContentText: () => code }] as never)
    const lead = 'The patient was admitted to this hospital for further evaluation and management.'.padEnd(110)
    const wrong: string[] = []
    for (let at = 0; at < sentence.length; at++) {
      // At a word's end the cut takes the place of the space.
      for (const end of ['', '.', '。']) {
        const text = `${lead}${sentence.slice(0, at).trimEnd()}\n\n${sentence.slice(at).trimStart()}${end}\nNext`
        const found = verifyDocumentQuote(sentence, text, { hardWrap: true })
        const established = hasEstablishingQuote([{ source: 'D1', ...found }], () => ({ resourceType: 'Composition', text }), cancer)
        if (found.verification === 'not-found' || established !== expected) wrong.push(`${sentence.slice(0, at)}|${sentence.slice(at)}${end}: ${found.verification} ${established}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it.each([['metastatic', 'rectal cancer.', 'rectal cancer'], ['metastatic rec', 'tal cancer.', 'rectal cancer'], ['', 'rectal cancer.', 'rectal cancer']])(
    'does not take the cancer of another organ for this one at a cut: %s | %s', (before, after, quote) => {
      const text = `${LEAD.padEnd(105)} for ${before}\n\n${after}`
      const [prostate] = codedCancers([{ resourceType: 'Encounter', getContentText: () => 'C61 - Malignant neoplasm of prostate' }] as never)
      const found = verifyDocumentQuote(quote, text, { hardWrap: true })
      expect(found.verification).not.toBe('not-found')
      expect(hasEstablishingQuote([{ source: 'L1', ...found }], () => ({ resourceType: 'DiagnosticReport', text }), prostate)).toBe(false)
    })

  it.each(['-', '*', '#', '>', '•', '●', '·', '○', '■', '※', '(2)', '（2）', '[2]', '②', '2.', '2)', '2、', 'b.', 'B)', 'ii.', 'IV)', '二、', 'B:', ''].flatMap((marker) => [`${marker} No evidence of recurrence`, `${marker}No evidence of recurrence`]))('does not read the next item or sentence into a long line: %s', (next) => {
    const text = `${LEAD.padEnd(105)} prostate cancer\n${next}`
    const [prostate] = codedCancers([{ resourceType: 'Encounter', getContentText: () => 'C61 - Malignant neoplasm of prostate' }] as never)
    expect(hasEstablishingQuote([{ source: 'L1', quote: 'prostate cancer', verification: 'exact' }], () => ({ resourceType: 'Composition', text }), prostate)).toBe(true)
  })

  it('accepts the cancer whose own name was cut', () => {
    const result = finalize([report('rep-1', `${LEAD.padEnd(105)} diagnostic of multiple mye\n\nloma.`)], (key) => [{ source: key, quote: 'diagnostic of multiple myeloma' }])
    expect(result.problems[0].label).toBe('Multiple myeloma, not in remission')
  })

  it('does not accept a visit as the source of the passage', () => {
    expect(hasEstablishingQuote(
      [{ source: 'E1', quote: 'Multiple myeloma not having achieved remission', verification: 'exact' }],
      () => ({ resourceType: 'Encounter' }),
    )).toBe(false)
  })

  // Round-1 review of #740: each of these was reproduced against the first version.
  it('reads the passage in its sentence, clause by clause', () => {
    const quoted = (quote: string, text = quote) => hasEstablishingQuote(
      [{ source: 'L1', quote, verification: 'exact' }],
      () => ({ resourceType: 'DiagnosticReport', text }),
    )
    // A real sentence that says nothing about a malignancy.
    expect(quoted('Normocellular marrow.')).toBe(false)
    // The disease name copied out of a rule-out sentence.
    expect(quoted('multiple myeloma', 'Hb 9.8.\nAnemia, r/o multiple myeloma.\nSuggest SPEP.')).toBe(false)
    expect(quoted('No evidence of malignancy.')).toBe(false)
    // A negated feature beside an established cancer does not unsay the cancer.
    expect(quoted('Prostatic adenocarcinoma, no perineural invasion.')).toBe(true)
    expect(quoted('HCC, s/p RFA')).toBe(true)
  })

  it('needs a passage for each cancer of a row that names two', () => {
    const cancers = codedCancers(buildSourceCatalog(input([]) as never))
    const source = () => ({ resourceType: 'DiagnosticReport', text: 'Bone marrow: plasma cell myeloma, kappa type.' })
    const evidence = [{ source: 'L1', quote: 'plasma cell myeloma, kappa type', verification: 'exact' as const }]
    const myeloma = cancers.find((c) => c.code === 'C90.00')!, prostate = cancers.find((c) => c.code === 'C61')!
    expect(hasEstablishingQuote(evidence, source, myeloma, [prostate])).toBe(true)
    // Round 2: a passage about another coded cancer supports neither a shared nor a single row.
    expect(hasEstablishingQuote(evidence, source, prostate, [myeloma])).toBe(false)
    // A biopsy sentence that names no organ still supports the row's own cancer.
    const biopsy = () => ({ resourceType: 'DiagnosticReport', text: 'Adenocarcinoma, Gleason score 4+3.' })
    expect(hasEstablishingQuote([{ source: 'L2', quote: 'Adenocarcinoma, Gleason score 4+3.', verification: 'exact' }], biopsy, prostate, [myeloma])).toBe(true)
  })

  it('does not take a report about a cancer of another organ as evidence for this one', () => {
    const coded = (line: string) => codedCancers([{ resourceType: 'Encounter', getContentText: () => line }] as never)[0]
    const stands = (quote: string, cancer: ReturnType<typeof coded>) => hasEstablishingQuote(
      [{ source: 'L1', quote, verification: 'exact' }], () => ({ resourceType: 'DiagnosticReport', text: quote }), cancer, [])
    const prostate = coded('C61 - Malignant neoplasm of prostate')
    expect(stands('HCC', prostate)).toBe(false)
    expect(stands('Lung adenocarcinoma.', prostate)).toBe(false)
    expect(stands('Adenocarcinoma, Gleason score 4+3.', prostate)).toBe(true)
    // The organ's own words and abbreviation still stand for its cancer.
    const liver = coded('C22.0 - Liver cell carcinoma')
    expect(stands('HCC, s/p RFA', liver)).toBe(true)
    expect(stands('Hepatocellular carcinoma, moderately differentiated.', liver)).toBe(true)
    expect(stands('Lung adenocarcinoma.', liver)).toBe(false)
    // A relative's cancer is not the patient's.
    expect(stands('Family history of prostate cancer in father.', prostate)).toBe(false)
    expect(stands('父親有攝護腺癌', prostate)).toBe(false)
    expect(stands('父：攝護腺癌', prostate)).toBe(false)
    // A plain Chinese negation; a negated spread beside the cancer does not unsay it.
    expect(stands('無攝護腺癌', prostate)).toBe(false)
    expect(stands('攝護腺癌，無遠端轉移', prostate)).toBe(true)
    expect(stands('攝護腺癌無遠端轉移', prostate)).toBe(true)
    expect(stands('攝護腺癌未接受治療', prostate)).toBe(true)
    expect(stands('未見攝護腺惡性腫瘤', prostate)).toBe(false)
    expect(stands('哥哥罹患攝護腺癌', prostate)).toBe(false)
    expect(stands('肝母細胞瘤', coded('C22.2 - 肝母細胞瘤'))).toBe(true)
    expect(stands('Prostate cancer treated with chemotherapy.', prostate)).toBe(true)
    // The abbreviation names the coded liver cancer in a row and in the headline.
    expect(cancersOfRow({ label: 'HCC' }, [liver]).map((c) => c.code)).toEqual(['C22.0'])
    expect(removeClaimCodeOnlyCancers('HCC and CKD', [liver], 'fallback', ['HCC'])).toBe('CKD')
    expect(removeClaimCodeOnlyCancers('Liver cirrhosis and CKD', [liver], 'fallback')).toBe('Liver cirrhosis and CKD')
    // An unconfirmed bile duct cancer (C22.1) is not the headline's HCC.
    const bileDuct = coded('C22.1 - Intrahepatic bile duct carcinoma')
    expect(removeClaimCodeOnlyCancers('HCC and CKD', [bileDuct], 'fallback')).toBe('HCC and CKD')
    expect(stands('Intrahepatic cholangiocarcinoma.', bileDuct)).toBe(true)
    // A sub-site display (cecum, pyloric antrum) is still its organ, by ICD category.
    expect(stands('Colonic adenocarcinoma', coded('C18.0 - Malignant neoplasm of cecum'))).toBe(true)
    expect(stands('Gastric adenocarcinoma', coded('C16.3 - Malignant neoplasm of pyloric antrum'))).toBe(true)
    expect(stands('HCC', coded('C18.0 - Malignant neoplasm of cecum'))).toBe(false)
    expect(stands('Colonic adenocarcinoma', coded('C21.0 - Malignant neoplasm of anus, unspecified'))).toBe(false)
    expect(stands('Squamous cell carcinoma of anal canal', coded('C21.0 - Malignant neoplasm of anus, unspecified'))).toBe(true)
  })

  it('matches short organ names, codes without a display, and not a benign tumour', () => {
    const entry = (text: string) => ({ resourceType: 'Encounter', getContentText: () => text }) as never
    const lung = codedCancers([entry('C34.90 - Malignant neoplasm of unspecified part of unspecified bronchus or lung')])
    expect(cancersOfRow({ label: 'Lung cancer' }, lung).map((c) => c.code)).toEqual(['C34.90'])
    expect(removeClaimCodeOnlyCancers('70M with lung cancer, CKD stage 3', lung, 'fallback')).toBe('70M with CKD stage 3')
    const bare = codedCancers([entry('C61')])
    expect(cancersOfRow({ label: 'Prostate cancer', basis: '1 visit, C61' }, bare).map((c) => c.code)).toEqual(['C61'])
    const prostate = codedCancers([entry('C61 - Malignant neoplasm of prostate')])
    expect(cancersOfRow({ label: 'Benign prostate tumor' }, prostate)).toEqual([])
    expect(removeClaimCodeOnlyCancers('70M with benign prostate tumor and CKD', prostate, 'fallback')).toBe('70M with benign prostate tumor and CKD')
    // Round 3: a benign item elsewhere in the headline does not keep the cancer in it.
    expect(removeClaimCodeOnlyCancers('70M with prostate cancer and benign prostatic hyperplasia', prostate, 'fallback'))
      .toBe('70M with benign prostatic hyperplasia')
    const quoted = (quote: string) => hasEstablishingQuote(
      [{ source: 'L1', quote, verification: 'exact' }], () => ({ resourceType: 'DiagnosticReport', text: quote }), prostate[0], [])
    // A report calling the tumour benign, or naming another disease, supports no prostate cancer.
    expect(quoted('Benign prostate tumor.')).toBe(false)
    expect(quoted('Multiple myeloma.')).toBe(false)
    expect(quoted('Adenocarcinoma, Gleason score 4+3.')).toBe(true)
    expect(removeClaimCodeOnlyCancers('Prostate cancer: CKD stage 3', prostate, 'fallback')).toBe('CKD stage 3')
  })

  // Found on a real capture (2026-12-05): the code's display was Chinese only, the
  // model wrote English, and the marked cancer stayed in the headline.
  it('takes a marked cancer out of the headline when its code display does not name it', () => {
    const data = {
      encounters: [visit('enc-1', '2026-06-01', icd('C34.90', '肺惡性腫瘤'), icd('N18.3', 'Chronic kidney disease, stage 3'))],
      medications: [], procedures: [], diagnosticReports: [], observations: [],
    }
    const catalog = buildSourceCatalog(data as never)
    const result = useCase.finalizeResult({
      ...empty,
      headline: '70M with lung adenocarcinoma s/p lobectomy, CKD stage 3, and history of prostate biopsy',
      problems: [
        { label: 'Lung adenocarcinoma, s/p lobectomy', basis: '1 visit, C34.90', kind: 'diagnosis', basisSources: [keyOf(catalog, 'enc-1')] },
        { label: 'CKD stage 3', basis: '1 visit, N18.3', kind: 'diagnosis', basisSources: [keyOf(catalog, 'enc-1')] },
      ],
    } as never, catalog, { clinicalData: data as never, locale: 'en' })
    expect(result.problems[0].label).toMatch(/claim code only, unconfirmed/)
    expect(result.headline).toBe('70M with CKD stage 3, and history of prostate biopsy')
    // Round 5: the marked row's generic word ("cancer") does not take another, established cancer along.
    const prostate = codedCancers([{ resourceType: 'Encounter', getContentText: () => 'C61 - Malignant neoplasm of prostate' } as never])
    expect(removeClaimCodeOnlyCancers('70M with prostate cancer, colon cancer and CKD', prostate, 'fallback', ['Prostate cancer']))
      .toBe('70M with colon cancer, and CKD')
  })

  // Written after a clinic record: one lung cancer under two codes, a second cancer in the same sentence.
  it.each([['quotes both cancers', 'LLL lung cancer and thymic cancer s/p operation', 'LLL lung cancer and thymic cancer s/p operation'], ['quotes each its own passage', 'Lung adenocarcinoma, on targeted therapy', 'thymic cancer s/p operation']])(
    'keeps a lung cancer with two codes and a thymic cancer in the headline when the model %s', (_, lungQuote, thymicQuote) => {
      const data = {
        encounters: [visit('enc-1', '2026-06-01', icd('C34.30', '肺下葉惡性腫瘤'), icd('C37', '胸腺惡性腫瘤')), visit('enc-2', '2026-07-01', icd('C34.31', '右側肺下葉惡性腫瘤'))],
        medications: [], procedures: [], observations: [],
        diagnosticReports: [report('rep-1', 'Known history of LLL lung cancer and thymic cancer s/p operation. Lung adenocarcinoma, on targeted therapy.')],
      }
      const catalog = buildSourceCatalog(data as never), source = keyOf(catalog, 'rep-1')
      const result = useCase.finalizeResult({
        ...empty,
        headline: '77M with lung adenocarcinoma on targeted therapy, thymic cancer s/p operation, and hypertension',
        problems: [
          { label: 'Lung adenocarcinoma', basis: '46 visits, C34.30', kind: 'diagnosis', basisSources: [keyOf(catalog, 'enc-1')], documentEvidence: [{ source, quote: lungQuote }] },
          { label: 'Thymic cancer', basis: '1 visit, C37', kind: 'diagnosis', basisSources: [keyOf(catalog, 'enc-1')], documentEvidence: [{ source, quote: thymicQuote }] },
        ],
      } as never, catalog, { clinicalData: data as never, locale: 'en' })
      expect(result.problems.map((row) => row.label)).toEqual(['Lung adenocarcinoma', 'Thymic cancer'])
      expect(result.headline).toBe('77M with lung adenocarcinoma on targeted therapy, thymic cancer s/p operation, and hypertension')
    })

  it('keeps the cancer as a diagnosis when the model quotes the report that states it', () => {
    const result = finalize(
      [report('rep-1', 'Bone marrow: plasma cell myeloma, kappa type, 40% plasma cells.')],
      (key) => [{ source: key, quote: 'plasma cell myeloma, kappa type' }],
    )
    expect(result.problems[0].label).toBe('Multiple myeloma, not in remission')
    expect(result.problems[0].metric).toBeTruthy()
    // Prostate cancer is still only a code.
    expect(result.headline).toBe('70M with multiple myeloma (not in remission), CKD stage 3b, and BPH')
  })

  it('writes the marker once, in the language of the label', () => {
    expect(withClaimCodeMarker('多發性骨髓瘤')).toBe('多發性骨髓瘤（僅申報碼，未確認）')
    expect(withClaimCodeMarker('多發性骨髓瘤（僅申報碼，未確認）')).toBe('多發性骨髓瘤（僅申報碼，未確認）')
    expect(removeClaimCodeOnlyCancers('多發性骨髓瘤', codedCancers(buildSourceCatalog(input([]) as never)).filter((c) => c.code === 'C90.00'), '跨院健康紀錄摘要'))
      .toBe('跨院健康紀錄摘要')
  })

  it('asks the model for the passage on every harness', () => {
    for (const harnessProfile of [undefined, 'local-small'] as const) {
      const [system] = useCase.buildBatchModuleMessages({
        clinicalContext: 'x', piiLiterals: [], catalog: [], locale: 'en', audience: 'medical', harnessProfile,
      } as never)
      expect(system.content).toContain('CANCER EVIDENCE: a visit code does not establish a cancer.')
    }
  })
})

// A visit note prints the claim's diagnoses under the assessment. Synthetic.
describe('a cited document whose passage the model did not return', () => {
  const claimLines = '203.0   MULTIPLE MYELOMA\nC90.00               Multiple myeloma not having achieved remission'
  const label = (conclusion: string, quote?: string) => finalize([report('rep-1', conclusion)],
    quote ? (source) => [{ source, quote }] : undefined, true).problems[0]

  it('takes the line of that document which states the cancer', () => {
    const row = label('Past history:\nMultiple myeloma s/p chemotherapy in 2024\nHypertension')
    expect(row.label).toBe('Multiple myeloma, not in remission')
    expect(row.documentEvidence).toEqual([expect.objectContaining({ quote: 'Multiple myeloma s/p chemotherapy in 2024', verification: 'exact' })])
  })

  it.each(['r/o multiple myeloma', 'Family history: multiple myeloma', 'Hypertension', claimLines,
    'FHx:\nMultiple myeloma s/p chemotherapy', 'Family history: mother, multiple myeloma s/p chemotherapy', 'Family history: HTN, multiple myeloma s/p chemotherapy',
    'Family history:\nMother: HTN, multiple myeloma s/p chemotherapy', 'Family history:\nHTN: father\n\nCancer: multiple myeloma s/p chemotherapy',
    'Mother had multiple myeloma s/p chemotherapy', '- s/p biopsy, pathology: no multiple myeloma', '- s/p biopsy, pathology: suspect multiple myeloma', '- s/p biopsy, pathology: multiple myeloma cannot be excluded',
    '- s/p biopsy, pathology: multiple myeloma can\'t be completely excluded', 'Multiple myeloma cannot exclude, s/p biopsy',
    'Family history:\n- HTN\n- Multiple myeloma s/p chemotherapy', 'Family history:\nMultiple myeloma', 'Family history:\nMultiple myeloma s/p chemotherapy', 'Rule out:\nMultiple myeloma', 'Multiple myeloma?', 'Multiple myeloma (-)',
    'Multiple myeloma, CKD stage 3', 'Multiple myeloma; CAD s/p PCI', 'Multiple myeloma, CAD, s/p PCI', 'Multiple myeloma and CAD s/p PCI', 'Multiple myeloma (-), s/p PCI',
    'No multiple myeloma. Adenocarcinoma s/p operation', 'C90.00\tMultiple myeloma not having achieved remission', 'C90.00   多發性骨髓瘤，未達到緩解'])('takes none from "%s"', (text) => {
    expect(label(text).label).toMatch(/unconfirmed/)
  })

  it('reads the patient\'s own history below the family\'s', () => {
    expect(label('Family history:\n- HTN\nPast history:\nMultiple myeloma s/p chemotherapy').label).toBe('Multiple myeloma, not in remission')
  })

  it('looks there when the returned passage joins two lines, and in every report when the row names none', () => {
    const text = 'Multiple myeloma IgG kappa, stage II\n- s/p chemotherapy in 2024'
    expect(label(text, 'Multiple myeloma IgG kappa, stage II, s/p chemotherapy in 2024').label).toBe('Multiple myeloma, not in remission')
    const uncited = finalize([report('rep-1', text)], undefined, false, '1 visit, C90.00; 2 reports').problems[0]
    expect(uncited.label).toBe('Multiple myeloma, not in remission')
    expect(finalize([report('rep-1', text)]).problems[0].label).toMatch(/claim code only/)
    // The passage is in rep-2, the model named rep-1.
    const wrongKey = finalize([report('rep-1', 'Hypertension'), report('rep-2', text)], (source) => [{ source, quote: 'Multiple myeloma IgG kappa,' }]).problems[0]
    expect(wrongKey.label).toBe('Multiple myeloma, not in remission')
    // The row opens the document the passage stands in.
    expect(wrongKey.basisSourceKeys).toContain(wrongKey.documentEvidence![0].source)
    expect(wrongKey.sourceKeys).toContain(wrongKey.documentEvidence![0].source)
    expect(finalize([report('rep-1', 'Hypertension'), report('rep-2', 'r/o multiple myeloma')], (source) => [{ source, quote: 'Multiple myeloma IgG kappa,' }]).problems[0].label).toMatch(/unconfirmed/)
  })

  it('reads a printed claim line as the code again', () => {
    expect(label(claimLines, 'C90.00               Multiple myeloma not having achieved remission').label).toMatch(/unconfirmed/)
    expect(label(claimLines, 'Multiple myeloma not having achieved remission').label).toMatch(/unconfirmed/)
  })
})
