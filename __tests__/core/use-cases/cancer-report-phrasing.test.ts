// How reports in Taiwan really write a cancer (owner, 2026-12-22: a CT stated
// the cancer and the row still read "claim code only"). Codes are named in
// Chinese only, as the 雲端病歷 supplies them.
import {
  GenerateMedicalSummaryUseCase,
  buildSourceCatalog,
} from '@/src/core/use-cases/medical-summary/generate-medical-summary.use-case'
import { codedCancers, quotedCancer, removeClaimCodeOnlyCancers, withCancerNote } from '@/src/core/use-cases/medical-summary/cancer-claim-code'

const coded = (...lines: string[]) =>
  codedCancers(lines.map((line) => ({ resourceType: 'Encounter', getContentText: () => line })) as never)
const read = (code: string, quote: string, after = '') => quotedCancer(
  [{ source: 'L1', quote, verification: 'exact' }], () => ({ resourceType: 'DiagnosticReport', text: quote + after }), coded(code)[0]).status

const BREAST = 'C50.911 - 右側乳房惡性腫瘤', LUNG = 'C34.90 - 肺惡性腫瘤', LIVER = 'C22.0 - 肝細胞癌'
const OVARY = 'C56.2 - 左側卵巢惡性腫瘤', UTERUS = 'C54.1 - 子宮內膜惡性腫瘤', PROSTATE = 'C61 - 攝護腺惡性腫瘤'

describe('the wording of a report', () => {
  it.each([
    [UTERUS, 'Endometrial ca s/p op'],
    [BREAST, 'Breast cancer s/p MRM without recurrence'],
    [BREAST, 'Breast cancer s/p MRM with no interval change'],
    [BREAST, 'Breast cancer with suspected lung metastasis'],
    [BREAST, 'No evidence of breast cancer recurrence'],
    [BREAST, 'Breast cancer s/p MRM. No evidence of recurrence or metastasis.'],
    [LIVER, 'Suspect HCC recurrence'],
    [LUNG, '肺癌術後無復發'],
    [LUNG, '肺癌術後無明顯復發及轉移'],
    [LUNG, 'Lung adenocarcinoma with brain metastasis'],
    [BREAST, 'Left breast invasive ductal carcinoma s/p BCS'],
    [BREAST, 'Bilateral lung metastases from breast cancer'],
    [UTERUS, 'EM ca (endometrial ca) s/p staging op, NED'],
    ['C11.9 - 鼻咽惡性腫瘤', 'NPC s/p CCRT'],
    ['C90.00 - 多發性骨髓瘤，未達到緩解', 'Multiple myeloma s/p chemotherapy'],
    ['C83.30 - 瀰漫性大B細胞淋巴瘤', 'DLBCL s/p R-CHOP'],
    ['C92.00 - 急性骨髓性白血病', 'AML in remission'],
    ['C66.9 - 輸尿管惡性腫瘤', 'Urothelial carcinoma s/p nephroureterectomy'],
    [OVARY, 'Ovary, left, excision: endometrioid carcinoma'],
    ['C78.7 - 肝續發性惡性腫瘤', 'Multiple liver metastases'],
    [OVARY, 'Ovarian endometrioid cell cancer, FIGO IA, grade 2, s/p debulking'],
    [OVARY, 'Endometrioid adenocarcinoma arising from endometriosis'],
    [OVARY, '卵巢癌合併子宮內膜異位'],
  ])('%s is stated by "%s"', (code, quote) => expect(read(code, quote)).toBe('stated'))

  // Round 5 of #836: organs outside the app's table, and those in it, read the same with and without a spread.
  it.each([
    ['C32.9 - 喉惡性腫瘤', 'Laryngeal cancer'], ['C10.9 - 口咽惡性腫瘤', 'Oropharyngeal cancer'], ['C13.9 - 下咽惡性腫瘤', 'Hypopharyngeal cancer'],
    ['C06.9 - 口腔惡性腫瘤', 'Oral cavity cancer'], ['C02.9 - 舌惡性腫瘤', 'Tongue cancer'], ['C23 - 膽囊惡性腫瘤', 'Gallbladder cancer'],
    ['C22.1 - 肝內膽管惡性腫瘤', 'Cholangiocarcinoma'], ['C60.9 - 陰莖惡性腫瘤', 'Penile cancer'], ['C62.90 - 睪丸惡性腫瘤', 'Testicular cancer'],
    ['C37 - 胸腺惡性腫瘤', 'Thymic carcinoma'], ['C51.9 - 外陰惡性腫瘤', 'Vulvar cancer'], ['C17.0 - 十二指腸惡性腫瘤', 'Duodenal cancer'],
    [BREAST, 'Breast cancer'], [LUNG, 'Lung cancer'], [LIVER, 'HCC'], [OVARY, 'Ovarian cancer'], [UTERUS, 'Endometrial cancer'], [PROSTATE, 'Prostate cancer'],
  ])('%s is stated by "%s" with or without a spread', (code, name) => {
    expect(['', ' with bone metastases', ' with brain metastases', ' with suspected bone metastasis', ' s/p op, no recurrence'].filter((rest) => read(code, name + rest) !== 'stated')).toEqual([])
  })

  it('reads a quote copied with its full stop without the next sentence', () => {
    expect(read(UTERUS, 'Endometrial cancer s/p staging surgery.', ' No evidence of recurrence.')).toBe('stated')
  })

  it.each([
    [LUNG, 'r/o lung cancer'],
    [LUNG, 'No evidence of lung cancer'],
    [LUNG, 'No metastatic lung cancer'],
    [LUNG, 'Suspected lung cancer with liver metastasis'],
    [LUNG, 'Suspicious for lung cancer versus recurrence of breast cancer'],
    [LUNG, 'Lung cancer screening, no nodule'],
    [LUNG, '疑似肺癌'],
    [LUNG, '肺癌可能'],
    [LUNG, '肺癌待排除'],
    [LUNG, 'Lung cancer is possible'],
    [LUNG, 'Lung nodule, cannot exclude lung cancer'],
    [LUNG, 'No evidence of lung cancer without contrast study'],
    [PROSTATE, 'Tumor marker follow up'],
    [PROSTATE, 'Ca 9.2 mg/dL'],
    [LUNG, 'Carcinoma of unknown primary'],
    [LUNG, 'Carcinoma of unknown primary with liver metastases'],
    [LUNG, 'Carcinoma of unknown primary with lung metastases'],
    [LUNG, 'Adenocarcinoma with liver metastases'],
    [LUNG, 'Endometrioid adenocarcinoma arising from endometriosis'],
    [LUNG, '原發不明癌'],
  ])('%s is not stated by "%s"', (code, quote) => expect(read(code, quote)).toBe('none'))

  it.each([
    [OVARY, 'Endometrial cancer s/p op'],
    [OVARY, 'Endometrial cancer with ovarian metastasis'],
    [OVARY, 'Uterus, endometrium, curettage: adenocarcinoma'],
    [LUNG, 'Breast cancer with lung metastasis'],
    ['C67.9 - 膀胱惡性腫瘤', 'Gallbladder cancer s/p op'],
  ])('%s: "%s" is the cancer of another organ', (code, quote) => expect(read(code, quote)).toBe('other-site'))

  // Round 1 of #836: one passage, read for the cancer it states and for the organ it only mentions.
  it.each([
    ['Breast cancer with suspected metastasis to lung', BREAST, LUNG],
    ['Breast cancer with metastases to the lung', BREAST, LUNG],
    ['Breast cancer with metastasis to left lung and liver', BREAST, LIVER],
    ['Breast ca with lung mets', BREAST, LUNG],
    // Round 2: "metastatic" before a cancer's name keeps the organ it started in.
    ['Metastatic breast cancer', BREAST, LUNG],
    ['Metastatic breast carcinoma s/p chemotherapy', BREAST, OVARY],
    ['Recurrent metastatic left breast cancer', BREAST, LUNG],
    ['Lung metastasis in breast cancer', BREAST, LUNG],
    ['Breast cancer with metastatic lung nodules', BREAST, LUNG],
    ['Breast cancer, metastatic to lung', BREAST, LUNG],
    ['Breast cancer with invasion of the lung', BREAST, LUNG],
    ['Breast cancer with no evidence of lung cancer', BREAST, LUNG],
    ['Breast cancer with no lung nodules', BREAST, LUNG],
    ['Breast cancer s/p RT with lung fibrosis', BREAST, LUNG],
    ['乳癌併肺轉移', BREAST, LUNG],
    ['Endometrial cancer with ovarian involvement', UTERUS, OVARY],
    ['Endometrial cancer s/p BSO with ovarian cyst', UTERUS, OVARY],
    ['Bladder cancer', 'C67.9 - 膀胱惡性腫瘤', 'C66.9 - 輸尿管惡性腫瘤'],
    ['Bladder urothelial carcinoma', 'C67.9 - 膀胱惡性腫瘤', 'C66.9 - 輸尿管惡性腫瘤'],
    ['Ureteral urothelial carcinoma', 'C66.9 - 輸尿管惡性腫瘤', 'C67.9 - 膀胱惡性腫瘤'],
    ['CML in remission', 'C92.10 - 慢性骨髓性白血病', 'C92.00 - 急性骨髓性白血病'],
    ['Chronic myeloid leukemia', 'C92.10 - Chronic myeloid leukemia', 'C92.00 - Acute myeloblastic leukemia'],
    ['CLL under observation', 'C91.10 - 慢性淋巴球性白血病', 'C92.00 - 急性骨髓性白血病'],
  ])('"%s" states %s, not %s', (quote, stated, mentioned) => {
    expect([read(stated, quote), read(mentioned, quote)]).toEqual(['stated', 'other-site'])
  })

  // Any everyday modifier around "<organ> cancer" leaves it the cancer of that organ and of no other.
  it('keeps the organ under everyday modifiers', () => {
    const organs: [string, string][] = [['breast', BREAST], ['lung', LUNG], ['ovarian', OVARY], ['endometrial', UTERUS], ['prostate', PROSTATE], ['liver', LIVER]]
    const phrases = ['metastatic X cancer', 'advanced X cancer', 'recurrent X cancer', 'stage IV X cancer', 'history of X cancer', 'X cancer s/p op', 'X cancer with bone metastasis',
      'X cancer with multiple metastases', 'X cancer, no metastasis', 'X cancer without distant metastasis', 'locally advanced X carcinoma', 'invasive X carcinoma', 'X cancer with lymph node involvement', 'cancer of the X', 'known case of X ca']
    const wrong = organs.flatMap(([word, own]) => phrases.flatMap((phrase) => organs.flatMap(([, code]) => {
      const text = phrase.replace('X', word), status = read(code, text)
      return status === (code === own ? 'stated' : 'other-site') ? [] : [`${text} / ${code}: ${status}`]
    })))
    expect(wrong).toEqual([])
  })

  it.each(['Renal angiomyolipoma (AML)', 'Right renal AML 1.2 cm'])('"%s" is no leukemia', (quote) =>
    expect(read('C92.00 - 急性骨髓性白血病', quote)).toBe('none'))

  it('states both cancers a report joins', () => {
    expect([read(UTERUS, 'Endometrial and ovarian cancer s/p op'), read(OVARY, 'Endometrial and ovarian cancer s/p op')]).toEqual(['stated', 'stated'])
  })

  it('does not take a suspected spread as the spread', () => {
    expect(read('C78.7 - 肝續發性惡性腫瘤', 'Colon cancer with suspected liver metastasis')).toBe('none')
  })
})

describe('the row and the headline', () => {
  const useCase = new GenerateMedicalSummaryUseCase()
  const run = (o: { codes: [string, string][]; label: string; basis: string; report?: string; quote?: string; headline: string }) => {
    const data = {
      encounters: o.codes.map(([code, display], i) => ({
        id: `e${i}`, period: { start: '2026-08-19T09:00:00+08:00' }, serviceProvider: { display: '示範醫院' },
        reasonCode: [{ coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code, display }], text: display }],
      })),
      medications: [], procedures: [], observations: [],
      diagnosticReports: o.report ? [{ id: 'r1', code: { text: 'CT' }, effectiveDateTime: '2026-05-01', conclusion: o.report }] : [],
    }
    const catalog = buildSourceCatalog(data as never)
    const key = (id: string) => catalog.find((entry) => entry.resourceId === id)!.key
    const result = useCase.finalizeResult({
      ...useCase.createEmptyAiResult(), headline: o.headline,
      problems: [{
        label: o.label, basis: o.basis, kind: 'diagnosis', basisSources: [key('e0')],
        ...(o.quote ? { documentEvidence: [{ source: key('r1'), quote: o.quote }] } : {}),
      }],
    } as never, catalog, { clinicalData: data as never, locale: 'en' })
    return [result.problems[0].label, result.headline]
  }
  const ovary: [string, string][] = [['C56.2', '左側卵巢惡性腫瘤'], ['C56.3', '雙側卵巢惡性腫瘤']]
  const report = 'Endometrial cancer s/p op. No recurrence.'
  const base = { codes: ovary, basis: '14 visits, C56.2/C56.3; CT report', headline: '62F with endometrial cancer s/p treatment, HBV, and HTN' }

  it('keeps the cancer the report states and says the code names another', () => {
    expect(run({ ...base, label: 'Endometrial cancer', report, quote: 'Endometrial cancer s/p op.' })).toEqual([
      'Endometrial cancer (claim code and report name different cancers; check pathology)', base.headline])
  })

  it('does not assert the coded cancer when the report states another', () => {
    expect(run({ ...base, label: 'Ovarian cancer', report, quote: 'Endometrial cancer s/p op.', headline: '62F with ovarian cancer, HBV, and HTN' })).toEqual([
      'Ovarian cancer (claim code and report name different cancers; check pathology)', '62F with HBV, and HTN'])
  })

  // An ovarian endometrioid carcinoma, as hospital notes write it, that a model named after the endometrium.
  it.each([
    'Ovarian endometrioid cell cancer, FIGO IA, grade 2, s/p debulking',
    'Left ovarian ca s/p op',
    'Endometrioid adenocarcinoma arising from endometriosis',
  ])('does not assert an endometrial cancer over "%s"', (quote) => {
    expect(run({ ...base, label: 'Endometrial cancer, s/p treatment', report: quote, quote })).toEqual([
      'Endometrial cancer, s/p treatment (claim code and report name another cancer; check pathology)', '62F with HBV, and HTN'])
    expect(run({ ...base, label: 'Ovarian cancer', report: quote, quote, headline: '62F with ovarian cancer, and HTN' })).toEqual([
      'Ovarian cancer', '62F with ovarian cancer, and HTN'])
  })

  // Round 4 of #836: a disease known by its initials.
  it.each(['HCC', 'RCC', 'NPC', 'AML', 'CML', 'CLL', 'DLBCL', 'NSCLC'])('takes a misnamed "%s" out of the headline too', (label) => {
    expect(run({ codes: [['C50.911', '右側乳房惡性腫瘤']], basis: '9 visits, C50.911; CT report', label, report: 'Breast cancer s/p MRM', quote: 'Breast cancer s/p MRM', headline: `62F with ${label}, and HTN` })).toEqual([
      `${label} (claim code and report name another cancer; check pathology)`, '62F with HTN'])
  })

  it.each([
    ['Endometrial cancer', ovary, 'Synchronous endometrial and ovarian cancer s/p op'],
    ['Urothelial carcinoma', [['C67.9', '膀胱惡性腫瘤']], 'Bladder urothelial carcinoma s/p TURBT'],
    ['Bladder cancer', [['C68.9', '泌尿器官惡性腫瘤']], 'Urothelial carcinoma s/p TURBT'],
    ['Breast cancer with liver metastases', [['C78.7', '肝續發性惡性腫瘤']], 'Multiple liver metastases'],
    ['Colorectal cancer', [['C20', '直腸惡性腫瘤']], 'Rectal cancer s/p LAR'],
  ] as [string, [string, string][], string][])('leaves the name "%s" alone', (label, codes, quote) => {
    expect(run({ codes, basis: codes.map(([code]) => code).join(', '), label, report: quote, quote, headline: `62F with ${label}` })[0]).toBe(label)
  })

  it('says to check the cited report when no passage of it could be checked', () => {
    expect(run({ ...base, label: 'Endometrial cancer', report })).toEqual([
      'Endometrial cancer (unconfirmed; check the cited report)', '62F with HBV, and HTN'])
  })

  it('still says claim code only when there is nothing but the code', () => {
    expect(run({ ...base, basis: '14 visits, C56.2/C56.3', label: 'Ovarian cancer', headline: '62F with ovarian cancer, and HTN' })).toEqual([
      'Ovarian cancer (claim code only, unconfirmed)', '62F with HTN'])
  })

  it('drops a marker the model wrote itself when the report states the cancer', () => {
    expect(run({ codes: ovary, basis: '14 visits, C56.2', label: 'Ovarian cancer (claim code only, unconfirmed)', report: 'Ovarian ca s/p debulking', quote: 'Ovarian ca s/p debulking', headline: '62F with ovarian cancer' })).toEqual([
      'Ovarian cancer', '62F with ovarian cancer'])
  })

  it('keeps a metastatic cancer whose primary the report states', () => {
    expect(run({
      codes: [['C18.7', '乙狀結腸惡性腫瘤'], ['C78.7', '肝續發性惡性腫瘤']], label: 'Colon cancer with liver metastases', basis: '9 visits, C18.7, C78.7',
      report: 'Colon cancer s/p op', quote: 'Colon cancer s/p op', headline: '62F with colon cancer with liver metastases, and HTN',
    })).toEqual(['Colon cancer with liver metastases', '62F with colon cancer with liver metastases, and HTN'])
  })

  it('separates two cancers that share one word in the headline', () => {
    expect(removeClaimCodeOnlyCancers('62F with endometrial and ovarian cancer, HTN', coded(OVARY), 'x')).toBe('62F with endometrial cancer, and HTN')
  })

  it('takes an unconfirmed metastatic cancer out of the headline', () => {
    expect(removeClaimCodeOnlyCancers('62F with metastatic breast cancer, HTN', coded(BREAST), 'x', ['Metastatic breast cancer'])).toBe('62F with HTN')
  })

  it('writes one note, in the language of the label', () => {
    expect(withCancerNote('子宮內膜癌（僅申報碼，未確認）', 'site-differs')).toBe('子宮內膜癌（申報碼與報告的癌別不同，請核對病理）')
  })
})
