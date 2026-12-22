// How reports in Taiwan really write a cancer (owner, 2026-12-22: a CT stated
// the cancer and the row still read "claim code only"). Codes are named in
// Chinese only, as the 雲端病歷 supplies them.
import {
  GenerateMedicalSummaryUseCase,
  buildSourceCatalog,
} from '@/src/core/use-cases/medical-summary/generate-medical-summary.use-case'
import { codedCancers, namesAnotherOrgan, quotedCancer, removeClaimCodeOnlyCancers, withCancerNote } from '@/src/core/use-cases/medical-summary/cancer-claim-code'
import { verifyDocumentQuote } from '@/src/core/utils/document-evidence.utils'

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
    ['C37 - 胸腺惡性腫瘤', 'Known history of LLL lung cancer and thymic cancer s/p operation'],
    ['C34.30 - 肺下葉惡性腫瘤', 'Known history of LLL lung cancer and thymic cancer s/p operation'],
    ['C37 - 胸腺惡性腫瘤', 'Squamous cell carcinoma of thymus'],
    [UTERUS, 'EM CA s/p op'],
    ['C43.31 - 鼻惡性黑色素瘤', 'malignant melanoma s/p operation'],
    ['C83.30 - 瀰漫性大B細胞淋巴瘤', 'DLBC lymphoma s/p complete course C/T'],
    ['C43.31 - 鼻惡性黑色素瘤', 'Left nasal melanoma s/p operation'],
    ['C75.4 - 頸動脈體惡性腫瘤', 'left carotid paraganglioma s/p left carotid body tumor removal'],
    ['C05.1 - 軟顎惡性腫瘤', 'Impression: LT PALATE CA S/P OP'],
    ['C22.1 - 肝內膽管癌', 'Small duct type cholangiocarcinoma, pT2, stage II; mixed with HCC, pT1a'],
    [LIVER, 'Small duct type cholangiocarcinoma, pT2, stage II; mixed with HCC, pT1a'],
  ])('%s is stated by "%s"', (code, quote) => expect(read(code, quote)).toBe('stated'))

  it.each([
    ['C16.9 - 胃惡性腫瘤', "took care of her husband's gastric cancer"],
    [BREAST, 'FH(+): sister diagnosed with breast cancer at age 62'],
    [UTERUS, 'Suspected endometrial carcinoma or breast cancer patient on Tamoxifen who present with uterine bleeding'],
    ['C34.30 - 肺下葉惡性腫瘤', 'Squamous cell carcinoma of thymus'],
    ['C43.31 - 鼻惡性黑色素瘤', 'Lung cancer s/p op'],
    ['C74.11 - Malignant neoplasm of medulla of right adrenal gland', 'Right adrenal tumor, suspect pheochromocytoma'],
    ['C64.2 - 左側腎惡性腫瘤', 'Left kidney tumor s/p partial nephrectomy'],
    ['C64.2 - 左側腎惡性腫瘤', 'lung metastasis in RLL stable; mass lesion left kidney r/o RCC'],
  ])('%s is not stated by "%s"', (code, quote) => expect(read(code, quote)).not.toBe('stated'))

  // Round 1 of #842: each cancer stands on words of its own.
  it.each([
    ['C71.9 - 腦惡性腫瘤', 'Brain MRI for lung cancer', 'other-site'], ['C71.9 - 腦惡性腫瘤', 'Brain MRI in breast cancer', 'other-site'], ['C37 - 胸腺惡性腫瘤', 'Thymic cyst in a patient with lung cancer', 'other-site'], ['C06.9 - 口腔惡性腫瘤', 'Lung cancer on oral chemotherapy', 'other-site'],
    ['C37 - 胸腺惡性腫瘤', 'Lung cancer and thymic cancer', 'stated'], ['C37 - 胸腺惡性腫瘤', 'Lung cancer and squamous cell carcinoma of the thymus', 'stated'], ['C71.9 - 腦惡性腫瘤', '肺癌及腦惡性腫瘤', 'stated'],
    ['C74.90 - 腎上腺惡性腫瘤', 'Lung cancer with right adrenal tumor', 'other-site'], ['C37 - 胸腺惡性腫瘤', 'Lung cancer and thymic tumor', 'other-site'], [LIVER, 'Breast cancer and liver tumor', 'other-site'], ['C37 - 胸腺惡性腫瘤', '肺癌合併胸腺腫瘤', 'other-site'],
    ['C74.90 - 腎上腺惡性腫瘤', 'Lung cancer with bone metastases and right adrenal tumor', 'other-site'], [LUNG, 'Lung cancer with right adrenal tumor', 'stated'], [LUNG, 'Lung tumor biopsy showed adenocarcinoma', 'stated'],
    ['C75.0 - 副甲狀腺惡性腫瘤', 'Thyroid cancer s/p total thyroidectomy and parathyroid tumor', 'other-site'], ['C75.0 - 副甲狀腺惡性腫瘤', 'Parathyroid carcinoma s/p op', 'stated'],
    ['C78.7 - 肝續發性惡性腫瘤', 'Colon cancer with liver tumor', 'none'], ['C78.7 - 肝續發性惡性腫瘤', 'Colon cancer with liver metastases', 'stated'], ['C78.7 - 肝續發性惡性腫瘤', 'Liver tumor', 'none'], ['C78.7 - 肝續發性惡性腫瘤', '肝腫瘤', 'none'], ['C78.7 - 肝續發性惡性腫瘤', 'Metastatic liver tumor', 'stated'], ['C78.7 - 肝續發性惡性腫瘤', 'Multiple liver metastases', 'stated'],
    ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor with lung metastases', 'stated'], [BREAST, 'Breast tumor with axillary lymph node metastasis', 'stated'], ['C64.2 - 左側腎惡性腫瘤', '腎腫瘤合併肺轉移', 'stated'],
    ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor without metastasis', 'none'], ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor with suspected lung metastases', 'none'], ['C64.2 - 左側腎惡性腫瘤', '腎腫瘤，無轉移', 'none'], ['C64.2 - 左側腎惡性腫瘤', '腎腫瘤未見肺轉移', 'none'],
    [BREAST, 'Daughter reports patient had breast cancer s/p mastectomy', 'stated'], [BREAST, 'Breast cancer per daughter', 'stated'], [LUNG, 'Patient with lung cancer accompanied by son', 'stated'],
    // Round 2: "mets", a spread after the comma, and a relative who lives with the patient.
    ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor with lung mets', 'stated'], [BREAST, 'Breast tumor with bone mets', 'stated'], ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor, lung metastases', 'stated'], ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor s/p nephrectomy, bone mets, lung mets', 'stated'], ['C64.2 - 左側腎惡性腫瘤', '左腎腫瘤，肺轉移', 'stated'],
    ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor, suspected lung metastases', 'none'], ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor, no lung mets', 'none'], ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor, metastasis cannot be excluded', 'none'], [LUNG, 'Lung cancer cannot be excluded', 'none'], ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor, r/o lung mets', 'none'], ['C74.90 - 腎上腺惡性腫瘤', 'Lung cancer, right adrenal tumor, bone mets', 'other-site'], ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor, liver tumor, lung metastases', 'none'],
    ['C78.7 - 肝續發性惡性腫瘤', 'Liver tumor, lung metastases', 'none'],
    [BREAST, 'Lives with mother suffering from breast cancer', 'none'], [BREAST, 'Lives with her mother undergoing treatment for breast cancer', 'none'], [BREAST, 'Came with her sister suffering from breast cancer', 'none'], [BREAST, 'Cared for by daughter with breast cancer', 'none'], [BREAST, 'Accompanied by her sister treated for breast cancer', 'none'],
    [BREAST, 'Breast cancer s/p MRM, came with her daughter for follow-up', 'stated'],
    // Round 3: recurrence and spread denied together, METs of exercise, and who told the history.
    ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor s/p nephrectomy, no evidence of recurrence or distant metastasis', 'none'], ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor s/p nephrectomy without recurrence or metastasis', 'none'], ['C64.2 - 左側腎惡性腫瘤', '腎腫瘤術後，無復發或轉移', 'none'], ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor with lung metastasis, no recurrence', 'stated'],
    ['C74.90 - 腎上腺惡性腫瘤', 'Right adrenal tumor, functional capacity > 4 METs', 'none'], ['C74.90 - 腎上腺惡性腫瘤', 'Right adrenal tumor, functional capacity > 4 METs, suspect pheochromocytoma', 'none'], ['C74.90 - 腎上腺惡性腫瘤', 'Right adrenal tumor, exercise tolerance: good, METs >4', 'none'], ['C74.90 - 腎上腺惡性腫瘤', 'Right adrenal tumor, 4METs', 'none'],
    [BREAST, 'History provided by daughter: patient had breast cancer s/p mastectomy', 'stated'], [BREAST, 'History obtained from daughter: breast cancer s/p mastectomy', 'stated'], [LUNG, 'Patient accompanied by daughter has lung cancer', 'stated'], [LUNG, 'Lung cancer, main caregiver: wife', 'stated'], [LUNG, 'Lung cancer, lives with son', 'stated'],
    [BREAST, 'Breast cancer s/p MRM (daughter at bedside)', 'stated'], [BREAST, 'Breast cancer s/p MRM, wife: main caregiver', 'stated'],
    [BREAST, "Her daughter's breast cancer", 'none'], [BREAST, 'Breast cancer in her aunt', 'none'], [BREAST, 'Breast cancer (aunt)', 'none'], [LUNG, 'Husband died of lung cancer', 'none'],
    [BREAST, "Daughter reports patient's sister had breast cancer", 'none'], [LUNG, 'Lives with husband who had lung cancer', 'none'], [BREAST, 'Daughter had breast cancer', 'none'],
    ['C74.11 - 右側腎上腺髓質惡性腫瘤', 'Right adrenal pheochromocytoma', 'stated'], ['C74.11 - 右側腎上腺髓質惡性腫瘤', 'Pheochromocytoma s/p adrenalectomy', 'stated'], ['C75.4 - 頸動脈體惡性腫瘤', 'Left carotid paraganglioma', 'stated'],
    ['C43.31 - 鼻惡性黑色素瘤', 'Cutaneous melanoma', 'stated'], ['C69.9 - 眼惡性腫瘤', 'Uveal melanoma', 'stated'], ['C69.9 - 眼惡性腫瘤', 'Choroidal malignant melanoma', 'stated'],
  ])('%s, by its own words: "%s" is %s', (code, quote, status) => expect(read(code, quote)).toBe(status))

  it.each([
    ['C74.11 - 右側腎上腺髓質惡性腫瘤', 'Left carotid paraganglioma'], ['C75.4 - 頸動脈體惡性腫瘤', 'Right adrenal pheochromocytoma'], ['C69.9 - 眼惡性腫瘤', 'Cutaneous melanoma'],
    ['C43.9 - 皮膚惡性黑色素瘤', 'Uveal melanoma'], ['C43.9 - 皮膚惡性黑色素瘤', 'Choroidal malignant melanoma'],
  ])('%s is not stated by the same disease of another organ: "%s"', (code, quote) => expect(read(code, quote)).not.toBe('stated'))

  // Round 4 of #842: whoever has the cancer, against whoever tells the history or lives with the patient.
  it.each(['husband', 'wife', 'son', 'daughter', 'aunt', 'uncle', 'cousin', 'grandmother', 'grandfather', 'mother', 'father', 'sister', 'brother'])(
    'a %s with breast cancer is not the patient', (who) => {
      const Who = who[0].toUpperCase() + who.slice(1)
      expect([`${Who}: breast cancer at age 50`, `Maternal ${who}: breast cancer`, `Breast cancer in maternal ${who}`, `Breast cancer in ${who}`, `Breast cancer in her ${who}`, `Breast cancer (${who})`, `Breast cancer (elder ${who})`, `${Who} breast cancer`,
        `${Who} had breast cancer`, `Her ${who} has breast cancer`, `Her ${who}'s breast cancer`, `${Who} died of breast cancer`, `Lives with ${who} who has breast cancer`, `Lives with ${who} suffering from breast cancer`, `Elder ${who} diagnosed with breast cancer`, `Patient has a ${who} with breast cancer`, `${Who} of the patient has breast cancer`, `${Who} reports patient's ${who} had breast cancer`]
        .filter((quote) => read(BREAST, quote) === 'stated')).toEqual([])
    })
  it.each(['husband', 'wife', 'son', 'daughter', 'aunt', 'cousin', 'grandmother'])('a %s beside the patient leaves the cancer theirs', (who) => {
    const Who = who[0].toUpperCase() + who.slice(1)
    expect([`${Who}: patient had breast cancer s/p mastectomy`, `${Who} reports patient had breast cancer s/p mastectomy`, `${Who} said the patient was diagnosed with breast cancer`, `History provided by ${who}: patient had breast cancer s/p mastectomy`, `History obtained from ${who}: breast cancer s/p mastectomy`, `Breast cancer per ${who}, accompanied by ${who}`, `Breast cancer s/p MRM, lives with ${who}`, `Breast cancer s/p MRM, discussed with ${who}`, `Patient accompanied by ${who} has breast cancer`]
      .filter((quote) => read(BREAST, quote) !== 'stated')).toEqual([])
  })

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

  // Reset round 1 of #836: each organ's cancer, English and Chinese, is stated under its own code and under no other.
  const SITE_CODES = [LIVER, LUNG, BREAST, OVARY, 'C18.9 - 大腸惡性腫瘤']
  const ORGAN_CANCERS: Array<[string, string, string]> = [
    ['C22.0 - 肝細胞癌', 'Hepatocellular carcinoma', '肝細胞癌'], ['C22.1 - 肝內膽管惡性腫瘤', 'Intrahepatic cholangiocarcinoma', '肝內膽管癌'],
    ['C23 - 膽囊惡性腫瘤', 'Gallbladder cancer', '膽囊癌'], ['C24.1 - 壺腹惡性腫瘤', 'Ampullary cancer', '壺腹癌'],
    ['C25.9 - 胰惡性腫瘤', 'Pancreatic cancer', '胰臟癌'], ['C16.9 - 胃惡性腫瘤', 'Gastric cancer', '胃癌'], ['C17.0 - 十二指腸惡性腫瘤', 'Duodenal cancer', '十二指腸癌'],
    ['C18.9 - 大腸惡性腫瘤', 'Colon cancer', '大腸癌'], ['C21.0 - 肛門惡性腫瘤', 'Anal cancer', '肛門癌'], ['C15.9 - 食道惡性腫瘤', 'Esophageal cancer', '食道癌'],
    ['C53.9 - 子宮頸惡性腫瘤', 'Cervical cancer', '子宮頸癌'], ['C54.1 - 子宮內膜惡性腫瘤', 'Endometrial cancer', '子宮內膜癌'], ['C56.9 - 卵巢惡性腫瘤', 'Ovarian cancer', '卵巢癌'],
    ['C64.9 - 腎惡性腫瘤', 'Renal cell carcinoma', '腎細胞癌'], ['C67.9 - 膀胱惡性腫瘤', 'Bladder cancer', '膀胱癌'], ['C61 - 攝護腺惡性腫瘤', 'Prostate cancer', '攝護腺癌'],
    ['C74.90 - 腎上腺惡性腫瘤', 'Adrenal cortical carcinoma', '腎上腺癌術後'], ['C71.9 - 腦惡性腫瘤', 'Malignant brain tumor', '腦惡性腫瘤'], ['C32.9 - 喉惡性腫瘤', 'Laryngeal cancer', '喉癌'],
    ['C02.9 - 舌惡性腫瘤', 'Tongue cancer', '舌癌'], ['C09.9 - 扁桃腺惡性腫瘤', 'Tonsillar cancer', '扁桃腺癌'], ['C13.9 - 下咽惡性腫瘤', 'Hypopharyngeal cancer', '下咽癌'], ['C07 - 腮腺惡性腫瘤', 'Parotid carcinoma', '腮腺癌'],
    ['C44.90 - 皮膚惡性腫瘤', 'Skin, back, excision: squamous cell carcinoma', '皮膚癌'], ['C37 - 胸腺惡性腫瘤', 'Thymic carcinoma', '胸腺癌'], ['C62.90 - 睪丸惡性腫瘤', 'Testicular cancer', '睪丸癌'],
    ['C60.9 - 陰莖惡性腫瘤', 'Penile cancer', '陰莖癌'], ['C51.9 - 外陰惡性腫瘤', 'Vulvar cancer', '外陰癌'], ['C52 - 陰道惡性腫瘤', 'Vaginal cancer', '陰道癌'], ['C57.00 - 輸卵管惡性腫瘤', 'Fallopian tube carcinoma', '輸卵管癌'],
    ['C34.90 - 肺惡性腫瘤', 'Lung cancer', '肺癌'], ['C50.919 - 乳房惡性腫瘤', 'Breast cancer', '乳癌'], ['C73 - 甲狀腺惡性腫瘤', 'Thyroid cancer', '甲狀腺癌'], ['C11.9 - 鼻咽惡性腫瘤', 'Nasopharyngeal carcinoma', '鼻咽癌'],
  ]
  it('states the cancer of each organ under its own code only', () => {
    const wrong: string[] = []
    for (const [code] of [...ORGAN_CANCERS, ['C24.0 - 肝外膽管惡性腫瘤']]) for (const [other, ...reports] of ORGAN_CANCERS) for (const quote of reports) for (const rest of ['', ' with liver metastases']) {
      const own = code === other || (code.startsWith('C24.0') && other.startsWith('C22.1'))
      const found = read(code, quote + rest)
      if (found !== (own ? 'stated' : 'other-site')) wrong.push(`${code} | ${quote}${rest}: ${found}`)
    }
    expect(wrong).toEqual([])
  })

  it.each([[LUNG, 'Lung, right upper lobe, lobectomy'], [BREAST, 'Breast, left, core needle biopsy'], [OVARY, 'Ovary, left, excision'], ['C18.9 - 大腸惡性腫瘤', 'Colon, sigmoid, resection'], ['C74.90 - 腎上腺惡性腫瘤', 'Adrenal gland, left, excision'], ['C44.90 - 皮膚惡性腫瘤', 'Skin, back, biopsy']])(
    '%s is stated by the diagnosis of its own specimen, with or without a spread: %s', (code, specimen) => {
      const wrong: string[] = []
      for (const join of [': ', ':\n', '\n']) for (const rest of ['', '. Brain metastases.', ', bone metastases', '\nMultiple liver metastases']) {
        const quote = `${specimen}${join}primary adenocarcinoma${rest}`
        if (read(code, quote) !== 'stated') wrong.push(quote)
        if (read(PROSTATE, quote) === 'stated') wrong.push(`prostate: ${quote}`)
      }
      for (const spread of ['with metastatic carcinoma in 2 of 10 lymph nodes', 'with lymph node metastasis (2/10)', 'and metastatic adenocarcinoma in regional lymph nodes']) {
        if (SITE_CODES.includes(code) && read(code, `${specimen}: primary adenocarcinoma ${spread}`) !== 'stated') wrong.push(`${specimen}: primary, ${spread}`)
      }
      // Where the tissue came from is not where the cancer began.
      for (const diagnosis of ['metastatic adenocarcinoma of unknown primary', 'adenocarcinoma, unknown primary', 'metastatic adenocarcinoma',
        'adenocarcinoma (metastatic)', 'adenocarcinoma of metastatic origin', 'metastasis of adenocarcinoma', 'metastatic poorly differentiated squamous cell carcinoma',
        'metastatic adenocarcinoma with necrosis', '轉移性腺癌']) {
        if ((SITE_CODES.includes(code) || diagnosis.includes('unknown')) && read(code, `${specimen}: ${diagnosis}`) === 'stated') wrong.push(`${specimen}: ${diagnosis}`)
      }
      expect(wrong).toEqual([])
    })

  it('calls a row misnamed for any organ but its own code\'s', () => {
    const wrong: string[] = []
    for (const [code] of ORGAN_CANCERS) for (const [other, ...labels] of ORGAN_CANCERS) for (const label of labels) {
      if (!label.includes(':') && namesAnotherOrgan(label, coded(code), []) !== (code !== other)) wrong.push(`${code} | ${label}`)
    }
    expect(wrong).toEqual([])
  })

  it.each(['Adenocarcinoma, Gleason score 4+3, bone metastases', 'Adenocarcinoma, no brain metastasis', 'Prostate cancer, bone metastases'])(
    'prostate cancer stays stated by "%s"', (quote) => expect(read(PROSTATE, quote)).toBe('stated'))

  it.each(['Skin, chest wall, biopsy: metastatic carcinoma', 'Brain MRI: no metastasis; invasive ductal carcinoma s/p oral chemotherapy', 'Invasive carcinoma, on oral tamoxifen'])(
    'an organ that is not where the cancer began does not differ from breast cancer: "%s"', (quote) => expect(read(BREAST, quote)).toBe('stated'))

  it.each(['C71.9 - 腦惡性腫瘤', 'C32.9 - 喉惡性腫瘤', 'C74.90 - 腎上腺惡性腫瘤', 'C44.90 - 皮膚惡性腫瘤', 'C80.1 - 惡性腫瘤，未明示', LUNG, 'C23 - 膽囊惡性腫瘤'])(
    '%s is not stated by a carcinoma given only with where it went', (code) => {
      expect(['Adenocarcinoma with brain and liver metastases', 'Adenocarcinoma with metastases in the left frontal brain', 'Metastatic adenocarcinoma with skin, adrenal and laryngeal metastases', 'Adenocarcinoma with brain, liver, and bone mets', 'Adenocarcinoma, brain metastases', 'Adenocarcinoma, moderately differentiated; brain and liver mets', 'Adenocarcinoma. Multiple liver metastases.', '腺癌，腦轉移', '腺癌合併腦轉移及肝轉移']
        .filter((quote) => read(code, quote) === 'stated')).toEqual([])
    })

  it.each([['C71.9 - 腦惡性腫瘤', 'Malignant brain tumor'], ['C71.9 - 腦惡性腫瘤', '腦惡性腫瘤'], ['C74.90 - 腎上腺惡性腫瘤', 'Adrenal cortical carcinoma'], ['C09.9 - 扁桃腺惡性腫瘤', 'Tonsillar cancer'], ['C02.9 - 舌惡性腫瘤', 'Squamous cell carcinoma of the tongue'], ['C24.9 - 膽道惡性腫瘤', 'Biliary tract cancer'], ['C23 - 膽囊惡性腫瘤', 'Biliary tract cancer']])(
    '%s is stated by "%s" and with its spread', (code, quote) => expect([read(code, quote), read(code, `${quote} with lung metastases`), read(code, `${quote} with lung, liver and bone metastases`)]).toEqual(['stated', 'stated', 'stated']))

  // Round 4: the sampled organ is not another cancer of the report either, whichever organ and code.
  it.each([['Liver', 'Liver cancer', LIVER], ['Lung', 'Lung cancer', LUNG], ['Breast', 'Breast cancer', BREAST], ['Ovary', 'Ovarian cancer', OVARY]])(
    'a metastatic %s sample never makes "%s" a cancer of the report', (organ, label, own) => {
      const wrong: string[] = []
      for (const sample of [`${organ} biopsy showed metastatic adenocarcinoma`, `${organ}, biopsy: metastatic adenocarcinoma`, `${organ}, core needle biopsy, adenocarcinoma (metastatic)`, `Metastatic adenocarcinoma in ${organ} biopsy`, `${organ} biopsy showed adenocarcinoma of unknown primary`,
        `Biopsy of ${organ.toLowerCase()} showed metastatic adenocarcinoma`, `CT-guided biopsy of the ${organ.toLowerCase()}: metastatic adenocarcinoma`, `${organ} tumor biopsy showed metastatic adenocarcinoma`, `${organ} tumor, biopsy: metastatic adenocarcinoma`,
        `${organ}, FNA: metastatic adenocarcinoma`, `${organ} aspiration cytology: metastatic adenocarcinoma`, `${organ}, biopsy: adenocarcinoma, metastatic`, `${organ} biopsy: adenocarcinoma, compatible with metastasis`]) {
        if (read(own, sample) !== 'none') wrong.push(`own code: ${sample}`)
        for (const code of ['C18.9 - 大腸惡性腫瘤', PROSTATE]) {
          const cancer = coded(code), name = code === PROSTATE ? 'Prostate cancer' : 'Colon cancer'
          for (const text of [sample, `${name}. ${sample}.`]) {
            const found = quotedCancer([{ source: 'L1', quote: text, verification: 'exact' }], () => ({ resourceType: 'DiagnosticReport', text }), cancer[0])
            if (found.otherSites.some((words) => words.test(label))) wrong.push(`${code}: ${text}`)
            if (text !== sample && (found.status !== 'stated' || !namesAnotherOrgan(label, cancer, found.otherSites))) wrong.push(`row: ${code}: ${text}`)
          }
        }
      }
      expect(wrong).toEqual([])
    })

  it.each([
    [LIVER, 'Liver biopsy showed metastatic adenocarcinoma', 'none'], [LIVER, 'Liver biopsy: metastatic adenocarcinoma', 'none'], [LIVER, 'Liver core needle biopsy revealed metastatic carcinoma', 'none'],
    [LIVER, 'Metastatic adenocarcinoma in liver biopsy', 'none'], [LIVER, 'Liver, biopsy, metastatic adenocarcinoma', 'none'], [LIVER, 'Liver biopsy showed adenocarcinoma of unknown primary', 'none'], [LIVER, '肝臟切片：轉移性腺癌', 'none'],
    [LIVER, 'Liver biopsy showed hepatocellular carcinoma', 'stated'], [LIVER, 'Biopsy of liver showed hepatocellular carcinoma', 'stated'], [LIVER, 'HCC s/p partial hepatectomy with lung metastases', 'stated'], [LUNG, 'CT-guided biopsy of lung: adenocarcinoma', 'stated'],
    [BREAST, 'Breast cancer, metastatic', 'stated'], [BREAST, 'Breast cancer s/p MRM with metastatic axillary lymph nodes', 'stated'], ['C18.9 - 大腸惡性腫瘤', 'Colon cancer s/p hemicolectomy, metastatic to liver s/p resection', 'stated'],
    [LUNG, 'Lung cancer with liver metastasis, liver biopsy proved', 'stated'], [LUNG, 'Lung biopsy showed adenocarcinoma', 'stated'], [LUNG, 'Lung wedge resection showed adenocarcinoma with metastatic lymph nodes', 'stated'],
    [LUNG, 'Lung biopsy showed metastatic lung adenocarcinoma', 'stated'], [LUNG, 'Lung cancer s/p resection with metastatic nodes', 'stated'], [PROSTATE, 'Metastatic prostate cancer s/p biopsy', 'stated'], [LUNG, '肺癌切除後轉移', 'stated'],
    [LUNG, 'Lung, right upper lobe, lobectomy, primary adenocarcinoma with metastatic carcinoma in 2 of 10 lymph nodes', 'stated'],
  ])('%s, sampled or named: "%s" is %s', (code, quote, status) => expect(read(code, quote)).toBe(status))

  it.each([
    ['C74.90 - 腎上腺惡性腫瘤', 'Lung cancer with right adrenal tumor'], [LUNG, 'Lung cancer with right adrenal tumor'], ['C64.2 - 左側腎惡性腫瘤', 'Left kidney tumor s/p partial nephrectomy'], ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor with lung metastases'], ['C64.2 - 左側腎惡性腫瘤', 'Renal tumor, lung mets'],
    ['C78.7 - 肝續發性惡性腫瘤', 'Colon cancer with liver tumor'], ['C71.9 - 腦惡性腫瘤', 'Brain MRI for lung cancer'], ['C37 - 胸腺惡性腫瘤', 'Lung cancer and thymic cancer'],
    ['C18.9 - 大腸惡性腫瘤', 'Liver biopsy showed metastatic adenocarcinoma'], ['C18.9 - 大腸惡性腫瘤', 'Colon cancer, liver biopsy showed metastatic adenocarcinoma'],
    [LIVER, 'Biopsy of liver showed metastatic adenocarcinoma'], [LIVER, 'Liver tumor, biopsy, metastatic adenocarcinoma'], [LIVER, 'Liver, biopsy, adenocarcinoma, metastatic'], [LUNG, 'Lung tumor, biopsy, adenocarcinoma'],
    [LIVER, 'Liver, biopsy, metastatic adenocarcinoma'], [LIVER, 'Liver biopsy showed metastatic adenocarcinoma'], [LIVER, 'Liver, biopsy, adenocarcinoma of unknown primary'], [LIVER, 'Liver, left lobe, resection, adenocarcinoma'],
    [LUNG, 'Lung, right upper lobe, lobectomy, primary adenocarcinoma with metastatic carcinoma in 2 of 10 lymph nodes'],
    [OVARY, 'Ovarian endometrioid carcinoma, FIGO IA, s/p debulking'], [OVARY, 'Endometrial cancer s/p staging operation'], [OVARY, 'Ovary, left, excision, endometrioid carcinoma'],
    [PROSTATE, 'Previously diagnosed metastatic rectal cancer'], [PROSTATE, 'Prostate cancer with bone, liver and lung metastases'], [PROSTATE, 'Adenocarcinoma, Gleason grade group 3'],
    ['C71.9 - 腦惡性腫瘤', 'Adenocarcinoma with brain, liver and bone metastases'], ['C23 - 膽囊惡性腫瘤', 'Cholangiocarcinoma with liver metastases'], ['C32.9 - 喉惡性腫瘤', 'Laryngeal cancer with bone metastases'],
    [BREAST, 'Breast cancer without evidence of recurrence'], [BREAST, 'Biopsy was negative for breast cancer'], [LUNG, 'Suspicious for lung cancer versus recurrence of breast cancer'], [OVARY, '卵巢癌合併子宮內膜異位'], ['C78.7 - 肝續發性惡性腫瘤', 'Multiple liver metastases'],
  ])('%s reads "%s" the same wherever its line is cut', (code, sentence) => {
    const lead = 'The patient was admitted to this hospital for further evaluation and management of the condition.'.padEnd(110)
    const status = (text: string) => {
      const found = verifyDocumentQuote(sentence, text, { hardWrap: true })
      return found.verification === 'not-found' ? 'not-found' : quotedCancer([{ source: 'D1', ...found }], () => ({ resourceType: 'Composition', text }), coded(code)[0]).status
    }
    const whole = status(`${sentence}\nNext`), wrong: string[] = []
    for (let at = 0; at < sentence.length; at++) {
      const [before, after] = [sentence.slice(0, at).trimEnd(), sentence.slice(at).trimStart()]
      const found = status(`${lead}${before}\n\n${after}\nNext`)
      if (found !== whole) wrong.push(`${before}|${after}: ${found}, not ${whole}`)
    }
    expect(wrong).toEqual([])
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

  it('does not turn the brain a lung cancer went to into a brain cancer', () => {
    const quote = 'Lung cancer with brain metastases'
    expect(run({ codes: [['C34.90', '肺惡性腫瘤']], basis: '9 visits, C34.90; CT report', label: 'Brain cancer', report: quote, quote, headline: '62F with brain cancer, and HTN' })).toEqual([
      'Brain cancer (claim code and report name another cancer; check pathology)', '62F with HTN'])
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
