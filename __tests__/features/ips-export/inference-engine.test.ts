import {
  buildEvidenceDigest,
  buildInferencePrompt,
  runProblemInference,
  hasPrimaryEvidence,
  inferencePiiFromPatient,
  type EvidenceDigest,
} from '@/features/ips-export/utils/inference-engine'
import type { ClinicalDataCollection } from '@/src/core/entities/clinical-data.entity'

// ── helpers ──────────────────────────────────────────────────────────────────

function makeData(partial: Partial<ClinicalDataCollection> = {}): ClinicalDataCollection {
  return {
    conditions: [],
    medications: [],
    medicationRemainingSummaries: [],
    allergies: [],
    observations: [],
    vitalSigns: [],
    diagnosticReports: [],
    imagingStudies: [],
    procedures: [],
    encounters: [],
    documentReferences: [],
    compositions: [],
    immunizations: [],
    consents: [],
    devices: [],
    carePlans: [],
    ...partial,
  }
}

/** Encode a (possibly Chinese) string to UTF-8 base64 the way the bridge does. */
function b64(s: string): string {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  bytes.forEach((b) => {
    bin += String.fromCharCode(b)
  })
  return btoa(bin)
}

// ── buildEvidenceDigest ──────────────────────────────────────────────────────

describe('buildEvidenceDigest — encounter ICDs', () => {
  it('groups by normalized ICD with count + recency + richest label', () => {
    const data = makeData({
      encounters: [
        {
          id: 'e1',
          period: { start: '2025-01-10' },
          reasonCode: [{ text: 'E11.9 第二型糖尿病', coding: [{ code: 'E119' }] }],
        },
        {
          id: 'e2',
          period: { start: '2025-03-20' },
          reasonCode: [{ coding: [{ code: 'E11.9' }] }],
        },
        {
          id: 'e3',
          period: { start: '2025-02-01' },
          reasonCode: [{ text: 'I10 原發性高血壓', coding: [{ code: 'I10' }] }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data)
    // E11.9 appears twice → sorted first by count.
    expect(digest.encounterIcds[0].icd10).toBe('E11.9')
    expect(digest.encounterIcds[0].count).toBe(2)
    expect(digest.encounterIcds[0].lastDate).toBe('2025-03-20')
    expect(digest.encounterIcds[0].textZh).toBe('E11.9 第二型糖尿病')
    expect(digest.encounterIcds[0].encounterIds).toEqual(['e1', 'e2'])
    expect(digest.encounterIcds[1].icd10).toBe('I10')
  })

  it('ignores reasonCodes with no usable code', () => {
    const data = makeData({
      encounters: [{ id: 'e1', reasonCode: [{ text: 'no code', coding: [{ display: 'X' }] }] }],
    })
    expect(buildEvidenceDigest(data).encounterIcds).toHaveLength(0)
  })
})

describe('buildEvidenceDigest — chronic meds', () => {
  it('keeps only chronic (continuous) meds and dedups by name', () => {
    const data = makeData({
      medications: [
        {
          id: 'm1',
          medicationCodeableConcept: { text: 'Metformin' },
          courseOfTherapyType: { coding: [{ code: 'continuous' }] },
          category: [{ text: '降血糖藥', coding: [{ display: 'ANTIDIABETICS' }] }],
        },
        {
          id: 'm2',
          medicationCodeableConcept: { text: 'Metformin' },
          courseOfTherapyType: { coding: [{ code: 'continuous' }] },
        },
        {
          id: 'm3',
          medicationCodeableConcept: { text: 'Amoxicillin' },
          // acute — no courseOfTherapyType
        },
      ],
    })
    const digest = buildEvidenceDigest(data)
    expect(digest.chronicMeds).toHaveLength(1)
    expect(digest.chronicMeds[0].name).toBe('Metformin')
    expect(digest.chronicMeds[0].classEn).toBe('ANTIDIABETICS')
    expect(digest.chronicMeds[0].classZh).toBe('降血糖藥')
  })
})

describe('buildEvidenceDigest — discharge excerpts', () => {
  it('decodes + strips HTML from a LOINC 18842-5 document', () => {
    const data = makeData({
      documentReferences: [
        {
          id: 'd1',
          date: '2025-04-01',
          type: { coding: [{ code: '18842-5', display: 'Discharge summary' }] },
          content: [{ attachment: { contentType: 'text/html', data: b64('<p>出院診斷：慢性腎臟病 第三期</p>') } }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data)
    expect(digest.dischargeExcerpts).toHaveLength(1)
    expect(digest.dischargeExcerpts[0].text).toContain('出院診斷：慢性腎臟病 第三期')
    expect(digest.dischargeExcerpts[0].kind).toBe('discharge-excerpt')
    expect(digest.dischargeExcerpts[0].truncated).toBe(false)
  })

  it('decodes &amp; last so an escaped entity is not double-unescaped', () => {
    const data = makeData({
      documentReferences: [
        {
          id: 'd-entity',
          type: { coding: [{ code: '18842-5' }] },
          content: [{ attachment: { data: b64('A&amp;lt;B and A&amp;B') } }],
        },
      ],
    })
    expect(buildEvidenceDigest(data).dischargeExcerpts[0].text).toBe('A&lt;B and A&B')
  })

  it('head/tail truncates an over-long narrative', () => {
    const long = 'HEAD_' + 'x'.repeat(500) + '_TAIL'
    const data = makeData({
      documentReferences: [
        {
          id: 'd1',
          type: { coding: [{ code: '18842-5' }] },
          content: [{ attachment: { data: b64(long) } }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 100)
    const ex = digest.dischargeExcerpts[0]
    expect(ex.truncated).toBe(true)
    expect(ex.text.length).toBeLessThan(long.length)
    expect(ex.text).toContain('HEAD_')
    expect(ex.text).toContain('_TAIL')
    expect(ex.text).toContain('…')
  })

  it('skips non-discharge documents', () => {
    const data = makeData({
      documentReferences: [
        {
          id: 'd1',
          type: { coding: [{ code: '11502-2', display: 'Lab report' }] },
          content: [{ attachment: { data: b64('<p>not a discharge</p>') } }],
        },
      ],
    })
    expect(buildEvidenceDigest(data).dischargeExcerpts).toHaveLength(0)
  })

  it('folds composition section narratives', () => {
    const data = makeData({
      compositions: [
        {
          id: 'c1',
          date: '2025-05-01',
          section: [
            { title: 'Diagnosis', text: { div: '<div>Heart failure NYHA II</div>' } },
            { title: 'Plan', text: { div: '<div>Continue carvedilol</div>' } },
          ],
        },
      ],
    })
    const digest = buildEvidenceDigest(data)
    const comp = digest.dischargeExcerpts.find((d) => d.kind === 'composition')
    expect(comp?.text).toContain('Heart failure NYHA II')
    expect(comp?.text).toContain('Continue carvedilol')
  })
})

describe('buildEvidenceDigest — abnormal labs', () => {
  it('keeps abnormal-by-interpretation and abnormal-by-range, drops normal', () => {
    const data = makeData({
      observations: [
        {
          id: 'o1',
          code: { text: 'HbA1c' },
          valueQuantity: { value: 9.2, unit: '%' },
          interpretation: { coding: [{ code: 'H' }] },
          effectiveDateTime: '2025-03-01',
        },
        {
          id: 'o2',
          code: { text: 'Creatinine' },
          valueQuantity: { value: 3.1, unit: 'mg/dL' },
          referenceRange: [{ low: { value: 0.6 }, high: { value: 1.3 } }],
          effectiveDateTime: '2025-02-01',
        },
        {
          id: 'o3',
          code: { text: 'Sodium' },
          valueQuantity: { value: 140, unit: 'mmol/L' },
          referenceRange: [{ low: { value: 135 }, high: { value: 145 } }],
          interpretation: { coding: [{ code: 'N' }] },
        },
      ],
    })
    const digest = buildEvidenceDigest(data)
    const names = digest.abnormalLabs.map((l) => l.name)
    expect(names).toContain('HbA1c')
    expect(names).toContain('Creatinine')
    expect(names).not.toContain('Sodium')
    // most recent first
    expect(digest.abnormalLabs[0].name).toBe('HbA1c')
  })

  it('scans diagnostic-report members and dedups by id', () => {
    const shared = {
      id: 'o1',
      code: { text: 'ALT' },
      valueQuantity: { value: 200, unit: 'U/L' },
      interpretation: { coding: [{ code: 'HH' }] },
    }
    const data = makeData({
      observations: [shared],
      diagnosticReports: [{ id: 'r1', _observations: [shared] }],
    })
    expect(buildEvidenceDigest(data).abnormalLabs).toHaveLength(1)
  })
})

describe('hasPrimaryEvidence', () => {
  const empty: EvidenceDigest = {
    encounterIcds: [],
    chronicMeds: [],
    dischargeExcerpts: [],
    abnormalLabs: [],
  }
  it('is false when only abnormal labs exist', () => {
    expect(hasPrimaryEvidence({ ...empty, abnormalLabs: [{ name: 'X', value: '1', obsId: 'o1' }] })).toBe(false)
  })
  it('is true with at least one primary source', () => {
    expect(hasPrimaryEvidence({ ...empty, chronicMeds: [{ name: 'Metformin', medId: 'm1' }] })).toBe(true)
  })
})

// ── runProblemInference (end-to-end with a mock LLM) ─────────────────────────

describe('runProblemInference', () => {
  const data = makeData({
    encounters: [
      { id: 'e1', period: { start: '2025-01-01' }, reasonCode: [{ coding: [{ code: 'E11.9' }] }] },
    ],
  })

  it('returns text-only problems (no coding) from the mock LLM output', async () => {
    const llm = jest.fn(async () =>
      JSON.stringify({
        problems: [
          { labelZh: '第二型糖尿病', labelEn: 'Type 2 diabetes', inferenceConfidence: 'high' },
        ],
      }),
    )
    const out = await runProblemInference({ data, llm })
    expect(out).toHaveLength(1)
    expect(out[0].id).toBe('inferred-0')
    expect(out[0].labelEn).toBe('Type 2 diabetes')
    // The problem list carries no diagnosis codes.
    expect(out[0]).not.toHaveProperty('coding')
    expect(out[0]).not.toHaveProperty('strategy')
  })

  it('dedups two candidates with the same normalized label', async () => {
    const llm = jest.fn(async () =>
      JSON.stringify({
        problems: [
          { labelEn: 'Type 2 diabetes', inferenceConfidence: 'high' },
          { labelEn: 'Type 2 diabetes', inferenceConfidence: 'medium' },
        ],
      }),
    )
    const out = await runProblemInference({ data, llm })
    expect(out).toHaveLength(1)
  })

  it('returns [] and does NOT call the LLM when there is no primary evidence', async () => {
    const llm = jest.fn(async () => '{"problems":[]}')
    const out = await runProblemInference({ data: makeData(), llm })
    expect(out).toEqual([])
    expect(llm).not.toHaveBeenCalled()
  })

  it('returns [] when the LLM call throws', async () => {
    const llm = jest.fn(async () => {
      throw new Error('network')
    })
    expect(await runProblemInference({ data, llm })).toEqual([])
  })

  it('returns [] when the LLM returns garbage', async () => {
    const llm = jest.fn(async () => 'I cannot help with that')
    expect(await runProblemInference({ data, llm })).toEqual([])
  })
})

// ── buildInferencePrompt ─────────────────────────────────────────────────────

describe('buildInferencePrompt', () => {
  it('embeds the digest and instructs a text-only (no-code) problem list', () => {
    const digest = buildEvidenceDigest(
      makeData({
        encounters: [{ id: 'e1', reasonCode: [{ coding: [{ code: 'E11.9' }] }] }],
        medications: [
          {
            id: 'm1',
            medicationCodeableConcept: { text: 'Metformin' },
            courseOfTherapyType: { coding: [{ code: 'continuous' }] },
          },
        ],
      }),
    )
    const [system, user] = buildInferencePrompt(digest)
    expect(system.role).toBe('system')
    expect(user.role).toBe('user')
    // digest present
    expect(user.content).toContain('E11.9')
    expect(user.content).toContain('Metformin')
    // NO SNOMED allowlist / coding machinery
    expect(user.content).not.toContain('44054006')
    expect(user.content.toLowerCase()).not.toContain('allowlist')
    expect(user.content.toLowerCase()).not.toContain('suggestedsnomed')
    // system prompt asks for names only, no codes
    expect(system.content.toLowerCase()).not.toContain('snomed ct concept')
    expect(system.content.toLowerCase()).toContain('text-only')
  })
})

describe('buildEvidenceDigest — excerpt identifier masking', () => {
  const SYNTHETIC_EXCERPT =
    '姓名：測試病人甲 病歷號：CHART-SYN-42 身分證：A123456789 ' +
    '出生日期：1962-04-15 電話：0912-000-111 ' +
    '測試病人甲因慢性腎臟病第三期入院。出院診斷：慢性腎臟病 第三期。' +
    '2025-11-20 採檢 HbA1c 9.2%'

  const patient = {
    id: 'synthetic-patient-1',
    resourceType: 'Patient',
    name: [{ text: '測試病人甲', family: '測試', given: ['病人甲'] }],
    identifier: [{ value: 'CHART-SYN-42' }],
    birthDate: '1962-04-15',
    telecom: [{ value: '0912-000-111' }],
  }

  it('masks names, chart numbers, IDs, phones, and labeled birth dates in discharge excerpts', () => {
    const data = makeData({
      documentReferences: [
        {
          id: 'd1',
          date: '2025-04-01',
          type: { coding: [{ code: '18842-5' }] },
          content: [{ attachment: { data: b64(SYNTHETIC_EXCERPT) } }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, inferencePiiFromPatient(patient))
    const text = digest.dischargeExcerpts[0].text
    expect(text).not.toMatch(/測試病人甲|CHART-SYN-42|A123456789|1962-04-15|0912-000-111/)
    expect(text).toContain('[已遮蔽]')
    expect(text).toContain('出院診斷：慢性腎臟病 第三期')
    expect(text).toContain('2025-11-20 採檢 HbA1c 9.2%')
  })

  it('masks composition narratives the same way', () => {
    const data = makeData({
      compositions: [
        {
          id: 'c1',
          date: '2025-05-01',
          section: [{ title: 'Diagnosis', text: { div: `<div>${SYNTHETIC_EXCERPT}</div>` } }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, inferencePiiFromPatient(patient))
    const text = digest.dischargeExcerpts[0].text
    expect(text).not.toMatch(/測試病人甲|CHART-SYN-42|A123456789|0912-000-111/)
    expect(text).toContain('慢性腎臟病 第三期')
  })

  it('keeps line boundaries so a Latin name before Sex is masked and addresses do not swallow later findings', () => {
    const chineseOnlyPatient = {
      id: 'synthetic-patient-zh',
      name: [{ text: '測試病人甲' }],
    }
    const longCourse = `地址：合成路甲號<br/>病程：肺炎<br/>HbA1c 9.2%<br/>${'病程文字'.repeat(45)}`
    const data = makeData({
      documentReferences: [
        {
          id: 'd-latin',
          type: { coding: [{ code: '18842-5' }] },
          content: [{ attachment: { data: b64('Patient Name: Test Patient Jia\nSex: F\nAssessment: CKD') } }],
        },
      ],
      compositions: [
        {
          id: 'c-short',
          section: [{ text: { div: '地址：合成路甲號<br/>病程：肺炎<br/>HbA1c 9.2%' } }],
        },
        {
          id: 'c-long',
          section: [{ text: { div: longCourse } }],
        },
      ],
    })
    const pii = inferencePiiFromPatient(chineseOnlyPatient)
    const digest = buildEvidenceDigest(data, new Date(), 6000, pii)
    const prompt = buildInferencePrompt(digest, pii)[1].content

    expect(prompt).not.toContain('Test Patient Jia')
    expect(prompt).not.toContain('合成路甲號')
    expect(prompt).toContain('Patient Name: [已遮蔽]')
    expect(prompt).toContain('Sex: F')
    expect(prompt).toContain('Assessment: CKD')
    expect(prompt).toContain('病程：肺炎')
    expect(prompt).toContain('HbA1c 9.2%')
    expect(digest.dischargeExcerpts.filter((excerpt) => excerpt.kind === 'composition')).toHaveLength(2)
    for (const excerpt of digest.dischargeExcerpts.filter((item) => item.kind === 'composition')) {
      expect(excerpt.text).toContain('地址：[已遮蔽]')
      expect(excerpt.text).toContain('病程：肺炎')
      expect(excerpt.text).toContain('HbA1c 9.2%')
    }
  })

  it('treats opening block tags as field boundaries when outer text is followed by a child block', () => {
    const pii = inferencePiiFromPatient({ name: [{ text: '測試病人甲' }] })
    const data = makeData({
      compositions: [
        {
          id: 'c-nested-name',
          section: [{ text: { div: '<div class="note">Patient Name: Test Patient Jia<div>Sex: F</div></div>' } }],
        },
        {
          id: 'c-nested-address',
          section: [{ text: { div: '<div>地址：合成路甲號<p>病程：肺炎</p></div>' } }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, pii)
    const prompt = buildInferencePrompt(digest, pii)[1].content
    const nameExcerpt = digest.dischargeExcerpts.find((excerpt) => excerpt.docId === 'c-nested-name')
    const addressExcerpt = digest.dischargeExcerpts.find((excerpt) => excerpt.docId === 'c-nested-address')

    expect(prompt).not.toContain('Test Patient Jia')
    expect(prompt).not.toContain('合成路甲號')
    expect(nameExcerpt?.text).toBe('Patient Name: [已遮蔽]\nSex: F')
    expect(addressExcerpt?.text).toBe('地址：[已遮蔽]\n病程：肺炎')
  })

  it('keeps table label/value pairs and masks identifiers in multi-column XHTML rows', () => {
    const pii = inferencePiiFromPatient({ name: [{ text: '測試病人甲' }] })
    const data = makeData({
      compositions: [
        {
          id: 'c-table',
          section: [{
            text: {
              div:
                '<table><tr><th>Patient Name:</th><td>Test Patient Jia</td><th>Sex:</th><td>F</td></tr>' +
                '<tr><th>地址：</th><td>合成路甲號</td><th>病程：</th><td>肺炎</td></tr></table>',
            },
          }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, pii)
    const prompt = buildInferencePrompt(digest, pii)[1].content
    const excerpt = digest.dischargeExcerpts.find((item) => item.docId === 'c-table')

    expect(prompt).not.toContain('Test Patient Jia')
    expect(prompt).not.toContain('合成路甲號')
    expect(excerpt?.text).toContain('Patient Name: [已遮蔽]')
    expect(excerpt?.text).toContain('Sex: F')
    expect(excerpt?.text).toContain('地址： [已遮蔽]')
    expect(excerpt?.text).toContain('病程： 肺炎')
  })

  it('pairs a header-only table row with the following data row before masking', () => {
    const pii = inferencePiiFromPatient({ name: [{ text: '測試病人甲' }] })
    const data = makeData({
      compositions: [
        {
          id: 'c-header-row',
          section: [{
            text: {
              div:
                '<table><thead><tr><th>Patient Name</th><th>Sex</th><th>Diagnosis</th></tr></thead>' +
                '<tbody><tr><td>Test Patient Jia</td><td>F</td><td>CKD</td></tr></tbody></table>',
            },
          }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, pii)
    const prompt = buildInferencePrompt(digest, pii)[1].content
    const excerpt = digest.dischargeExcerpts.find((item) => item.docId === 'c-header-row')

    expect(prompt).not.toContain('Test Patient Jia')
    expect(excerpt?.text).toContain('Patient Name: [已遮蔽]')
    expect(excerpt?.text).toContain('Sex: F')
    expect(excerpt?.text).toContain('Diagnosis: CKD')
  })

  it('does not double a header colon, and keeps colspan title tables intact', () => {
    const pii = inferencePiiFromPatient({ name: [{ text: '測試病人甲' }] })
    const data = makeData({
      compositions: [
        {
          id: 'c-header-colon',
          section: [{
            text: {
              div:
                '<table><tr><th>Patient Name:</th><th>Sex:</th></tr>' +
                '<tr><td>Test Patient Jia</td><td>F</td></tr></table>',
            },
          }],
        },
        {
          id: 'c-colspan-title',
          section: [{
            text: {
              div:
                '<table><tr><th colspan="2">出院摘要</th></tr>' +
                '<tr><th>出院診斷</th><td>肺炎</td></tr>' +
                '<tr><th>病程</th><td>已退燒</td></tr></table>',
            },
          }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, pii)
    const prompt = buildInferencePrompt(digest, pii)[1].content
    const colonExcerpt = digest.dischargeExcerpts.find((item) => item.docId === 'c-header-colon')
    const colspanExcerpt = digest.dischargeExcerpts.find((item) => item.docId === 'c-colspan-title')

    expect(prompt).not.toContain('Test Patient Jia')
    expect(colonExcerpt?.text).toContain('Patient Name: [已遮蔽]')
    expect(colonExcerpt?.text).not.toContain('Patient Name::')
    expect(colonExcerpt?.text).toContain('Sex: F')
    expect(colspanExcerpt?.text).toContain('出院診斷')
    expect(colspanExcerpt?.text).toContain('肺炎')
    expect(colspanExcerpt?.text).toContain('病程')
    expect(colspanExcerpt?.text).toContain('已退燒')
  })

  it('still pairs matching data rows when a later colspan note row is present', () => {
    const pii = inferencePiiFromPatient({ name: [{ text: '測試病人甲' }] })
    const data = makeData({
      compositions: [
        {
          id: 'c-header-note',
          section: [{
            text: {
              div:
                '<table><tr><th>Patient Name</th><th>Sex</th></tr>' +
                '<tr><td>Test Patient Jia</td><td>F</td></tr>' +
                '<tr><td colspan="2">病程穩定</td></tr></table>',
            },
          }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, pii)
    const prompt = buildInferencePrompt(digest, pii)[1].content
    const excerpt = digest.dischargeExcerpts.find((item) => item.docId === 'c-header-note')

    expect(prompt).not.toContain('Test Patient Jia')
    expect(excerpt?.text).toContain('Patient Name: [已遮蔽]')
    expect(excerpt?.text).toContain('Sex: F')
    expect(excerpt?.text).toContain('病程穩定')
  })

  it('strips formatting tags from a header before normalizing its trailing colon', () => {
    const pii = inferencePiiFromPatient({ name: [{ text: '測試病人甲' }] })
    const data = makeData({
      compositions: [
        {
          id: 'c-bold-header',
          section: [{
            text: {
              div:
                '<table><tr><th><b>Patient Name:</b></th><th><span>Sex</span></th></tr>' +
                '<tr><td>Test Patient Jia</td><td>F</td></tr></table>',
            },
          }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, pii)
    const prompt = buildInferencePrompt(digest, pii)[1].content
    const excerpt = digest.dischargeExcerpts.find((item) => item.docId === 'c-bold-header')

    expect(prompt).not.toContain('Test Patient Jia')
    expect(excerpt?.text).toContain('Patient Name: [已遮蔽]')
    expect(excerpt?.text).not.toMatch(/Patient Name:\s*:/)
    expect(excerpt?.text).toContain('Sex: F')
  })

  it('keeps a newline between adjacent header-row tables so a trailing name stays maskable', () => {
    const pii = inferencePiiFromPatient({ name: [{ text: '測試病人甲' }] })
    const data = makeData({
      compositions: [
        {
          id: 'c-adjacent-tables',
          section: [{
            text: {
              div:
                '<div><table><tr><th>Sex</th><th>Patient Name</th></tr>' +
                '<tr><td>F</td><td>Test Patient Jia</td></tr></table>' +
                '<table><tr><th>HbA1c</th><th>LDL</th></tr>' +
                '<tr><td>9.2%</td><td>100</td></tr></table></div>',
            },
          }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, pii)
    const prompt = buildInferencePrompt(digest, pii)[1].content
    const excerpt = digest.dischargeExcerpts.find((item) => item.docId === 'c-adjacent-tables')

    expect(prompt).not.toContain('Test Patient Jia')
    expect(excerpt?.text).toContain('Patient Name: [已遮蔽]')
    expect(excerpt?.text).toContain('HbA1c: 9.2%')
    expect(excerpt?.text).toContain('LDL: 100')
  })

  it('keeps a colspan title and still pairs the following header and data rows', () => {
    const pii = inferencePiiFromPatient({ name: [{ text: '測試病人甲' }] })
    const data = makeData({
      compositions: [
        {
          id: 'c-title-then-header',
          section: [{
            text: {
              div:
                '<table><tr><th colspan="2">出院摘要</th></tr>' +
                '<tr><th>Patient Name</th><th>Sex</th></tr>' +
                '<tr><td>Test Patient Jia</td><td>F</td></tr></table>',
            },
          }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, pii)
    const prompt = buildInferencePrompt(digest, pii)[1].content
    const excerpt = digest.dischargeExcerpts.find((item) => item.docId === 'c-title-then-header')

    expect(prompt).not.toContain('Test Patient Jia')
    expect(excerpt?.text).toContain('出院摘要')
    expect(excerpt?.text).toContain('Patient Name: [已遮蔽]')
    expect(excerpt?.text).toContain('Sex: F')
  })

  it('does not flatten a multi-cell identity row that contains a colspan name cell', () => {
    const pii = inferencePiiFromPatient({ name: [{ text: '測試病人甲' }] })
    const data = makeData({
      compositions: [
        {
          id: 'c-colspan-name',
          section: [{
            text: {
              div:
                '<table><tr><th>Patient Name:</th><td colspan="2">Test Patient Jia</td><td>Sex: F</td></tr>' +
                '<tr><th>Time</th><th>Test</th><th>Result</th><th>Unit</th></tr>' +
                '<tr><td>AM</td><td>LDL</td><td>100</td><td>mg/dL</td></tr></table>',
            },
          }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, pii)
    const prompt = buildInferencePrompt(digest, pii)[1].content
    const excerpt = digest.dischargeExcerpts.find((item) => item.docId === 'c-colspan-name')

    expect(prompt).not.toContain('Test Patient Jia')
    expect(excerpt?.text).toContain('Patient Name: [已遮蔽]')
    expect(excerpt?.text).toContain('Sex: F')
    expect(excerpt?.text).toContain('LDL')
    expect(excerpt?.text).toContain('100')
  })

  it.each(['<td></td>', '<td/>'])('keeps a blank note cell %s so the name column still pairs', (blankCell) => {
    const pii = inferencePiiFromPatient({ name: [{ text: '測試病人甲' }] })
    const data = makeData({
      compositions: [
        {
          id: 'c-self-closing',
          section: [{
            text: {
              div:
                '<table><tr><th colspan="2">摘要</th></tr>' +
                '<tr><th>Patient Name</th><th>備註</th></tr>' +
                `<tr><td>Test Patient Jia</td>${blankCell}</tr></table>`,
            },
          }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, pii)
    const prompt = buildInferencePrompt(digest, pii)[1].content
    const excerpt = digest.dischargeExcerpts.find((item) => item.docId === 'c-self-closing')

    expect(prompt).not.toContain('Test Patient Jia')
    expect(excerpt?.text).toContain('摘要')
    expect(excerpt?.text).toContain('Patient Name: [已遮蔽]')
  })

  it('masks a loaded name that inline tags split across adjacent spans', () => {
    const pii = inferencePiiFromPatient({ name: [{ text: '測試甲' }] })
    const data = makeData({
      compositions: [
        {
          id: 'c-split-name',
          section: [{ text: { div: '<div>姓名：<span>測</span><span>試甲</span></div>' } }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, pii)
    const prompt = buildInferencePrompt(digest, pii)[1].content
    const excerpt = digest.dischargeExcerpts.find((item) => item.docId === 'c-split-name')

    expect(prompt).not.toContain('測試甲')
    expect(prompt).not.toContain('測 試甲')
    expect(excerpt?.text).toContain('姓名：[已遮蔽]')
  })

  it('keeps the next clinical column when a paired address cell is blank', () => {
    const pii = inferencePiiFromPatient({ name: [{ text: '測試病人甲' }] })
    const data = makeData({
      compositions: [
        {
          id: 'c-blank-address',
          section: [{
            text: {
              div: '<table><tr><th>地址</th><th>病程</th></tr><tr><td/><td>肺炎</td></tr></table>',
            },
          }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, pii)
    const prompt = buildInferencePrompt(digest, pii)[1].content
    const excerpt = digest.dischargeExcerpts.find((item) => item.docId === 'c-blank-address')

    expect(prompt).toContain('病程: 肺炎')
    expect(excerpt?.text).toContain('病程: 肺炎')
    expect(excerpt?.text).not.toContain('[已遮蔽]')
  })

  it('keeps table caption text when pairing header and data rows', () => {
    const pii = inferencePiiFromPatient({ name: [{ text: '測試病人甲' }] })
    const data = makeData({
      compositions: [
        {
          id: 'c-caption',
          section: [{
            text: {
              div:
                '<table><caption>出院診斷：肺炎（疑似）</caption>' +
                '<tr><th>病程</th></tr><tr><td>已退燒</td></tr></table>',
            },
          }],
        },
      ],
    })
    const digest = buildEvidenceDigest(data, new Date(), 6000, pii)
    const excerpt = digest.dischargeExcerpts.find((item) => item.docId === 'c-caption')

    expect(excerpt?.text).toContain('出院診斷：肺炎（疑似）')
    expect(excerpt?.text).toContain('病程: 已退燒')
  })
})
