// IPS problem inference must mask identifiers in the exact request payload
// sent to the model, on both the primary hospital-model path and the Luna
// fallback that resends the same messages (issue #755).

import { act, renderHook } from '@testing-library/react'
import { APICallError } from 'ai'
import { useInferredProblems } from '@/features/ips-export/hooks/useInferredProblems'
import { resetHospitalModelAvailability } from '@/src/application/hooks/ai/hospital-model-fallback'
import { createVghtpeTvghbrainRuntimeProfile } from '@/src/application/launch/medcloud-launch-context'

const mockQuery = jest.fn()

const SYNTHETIC_PATIENT = {
  id: 'synthetic-patient-1',
  resourceType: 'Patient' as const,
  name: [{ text: '測試病人甲', family: '測試', given: ['病人甲'] }],
  identifier: [{ value: 'CHART-SYN-42' }],
  birthDate: '1962-04-15',
  telecom: [{ value: '0912-000-111' }],
}

const SYNTHETIC_DISCHARGE =
  '姓名：測試病人甲 病歷號：CHART-SYN-42 身分證：A123456789 ' +
  '出生日期：1962-04-15 電話：0912-000-111 ' +
  '測試病人甲因慢性腎臟病第三期入院。出院診斷：慢性腎臟病 第三期。' +
  '2025-11-20 採檢 HbA1c 9.2%'

const SYNTHETIC_COMPOSITION =
  'Patient Name: Test Patient Jia Chart No: SYN-7788 ' +
  'Diagnosis: type 2 diabetes. Continue metformin.'

const SYNTHETIC_LATIN_NAME_LINES =
  'Patient Name: Test Patient Jia\nSex: F\nAssessment: CKD'

const SYNTHETIC_SHORT_ADDRESS =
  '地址：合成路甲號<br/>病程：肺炎<br/>HbA1c 9.2%'

const SYNTHETIC_LONG_ADDRESS =
  `${SYNTHETIC_SHORT_ADDRESS}<br/>${'病程文字'.repeat(45)}`

const SYNTHETIC_NESTED_NAME =
  '<div class="note">Patient Name: Test Patient Jia<div>Sex: F</div></div>'

const SYNTHETIC_NESTED_ADDRESS =
  '<div>地址：合成路甲號<p>病程：肺炎</p></div>'

const SYNTHETIC_TABLE_FIELDS =
  '<table><tr><th>Patient Name:</th><td>Test Patient Jia</td><th>Sex:</th><td>F</td></tr>' +
  '<tr><th>地址：</th><td>合成路甲號</td><th>病程：</th><td>肺炎</td></tr></table>'

const SYNTHETIC_HEADER_ROW_TABLE =
  '<table><thead><tr><th>Patient Name</th><th>Sex</th><th>Diagnosis</th></tr></thead>' +
  '<tbody><tr><td>Test Patient Jia</td><td>F</td><td>CKD</td></tr></tbody></table>'

const SYNTHETIC_HEADER_COLON_TABLE =
  '<table><tr><th>Patient Name:</th><th>Sex:</th></tr>' +
  '<tr><td>Test Patient Jia</td><td>F</td></tr></table>'

const SYNTHETIC_COLSPAN_TITLE_TABLE =
  '<table><tr><th colspan="2">出院摘要</th></tr>' +
  '<tr><th>出院診斷</th><td>肺炎</td></tr>' +
  '<tr><th>病程</th><td>已退燒</td></tr></table>'

const SYNTHETIC_HEADER_NOTE_TABLE =
  '<table><tr><th>Patient Name</th><th>Sex</th></tr>' +
  '<tr><td>Test Patient Jia</td><td>F</td></tr>' +
  '<tr><td colspan="2">病程穩定</td></tr></table>'

const SYNTHETIC_BOLD_HEADER_TABLE =
  '<table><tr><th><b>Patient Name:</b></th><th><span>Sex</span></th></tr>' +
  '<tr><td>Test Patient Jia</td><td>F</td></tr></table>'

const SYNTHETIC_ADJACENT_TABLES =
  '<div><table><tr><th>Sex</th><th>Patient Name</th></tr>' +
  '<tr><td>F</td><td>Test Patient Jia</td></tr></table>' +
  '<table><tr><th>HbA1c</th><th>LDL</th></tr>' +
  '<tr><td>9.2%</td><td>100</td></tr></table></div>'

const SYNTHETIC_TITLE_THEN_HEADER_TABLE =
  '<table><tr><th colspan="2">出院摘要</th></tr>' +
  '<tr><th>Patient Name</th><th>Sex</th></tr>' +
  '<tr><td>Test Patient Jia</td><td>F</td></tr></table>'

const SYNTHETIC_COLSPAN_NAME_TABLE =
  '<table><tr><th>Patient Name:</th><td colspan="2">Test Patient Jia</td><td>Sex: F</td></tr>' +
  '<tr><th>Time</th><th>Test</th><th>Result</th><th>Unit</th></tr>' +
  '<tr><td>AM</td><td>LDL</td><td>100</td><td>mg/dL</td></tr></table>'

const SYNTHETIC_SELF_CLOSING_CELL_TABLE =
  '<table><tr><th colspan="2">摘要</th></tr>' +
  '<tr><th>Patient Name</th><th>備註</th></tr>' +
  '<tr><td>Test Patient Jia</td><td/></tr></table>'

const SYNTHETIC_SPLIT_NAME =
  '<div>姓名：<span>測試</span><span>病人甲</span></div>'

const SYNTHETIC_BLANK_ADDRESS_TABLE =
  '<table><tr><th>地址</th><th>病程</th></tr><tr><td/><td>肺炎</td></tr></table>'

const SYNTHETIC_CAPTION_TABLE =
  '<table><caption>出院診斷：肺炎（疑似）</caption>' +
  '<tr><th>病程</th></tr><tr><td>已退燒</td></tr></table>'

const IDENTIFIERS = [
  '測試病人甲',
  'CHART-SYN-42',
  'A123456789',
  '1962-04-15',
  '0912-000-111',
  'Test Patient Jia',
  'SYN-7788',
  '合成路甲號',
]

const CLINICAL_KEPT = [
  '出院診斷：慢性腎臟病 第三期',
  '2025-11-20 採檢 HbA1c 9.2%',
  'Diagnosis: type 2 diabetes',
  'Continue metformin',
  'Sex: F',
  'Diagnosis: CKD',
  'Assessment: CKD',
  '出院診斷',
  '肺炎',
  '已退燒',
  '病程穩定',
  'HbA1c: 9.2%',
  'LDL: 100',
  '出院摘要',
  'LDL',
  'mg/dL',
  '摘要',
  '病程：肺炎',
  'HbA1c 9.2%',
  '病程： 肺炎',
  '病程: 肺炎',
  '肺炎（疑似）',
  '病程: 已退燒',
]

function b64(s: string): string {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  bytes.forEach((b) => {
    bin += String.fromCharCode(b)
  })
  return btoa(bin)
}

const CANNED_LLM_RESPONSE = JSON.stringify({
  problems: [
    {
      labelZh: '慢性腎臟病',
      labelEn: 'Chronic kidney disease',
      inferenceConfidence: 'high',
    },
  ],
})

const hospitalProfile = createVghtpeTvghbrainRuntimeProfile('synthetic-key')

const mockAiConfigState = {
  apiKey: 'test-key',
  geminiKey: null as string | null,
  claudeKey: '',
  perplexityKey: null as string | null,
  openAiCompatible: null,
  openAiCompatibleProfiles: [hospitalProfile],
}

jest.mock('@/src/application/hooks/medical-summary/medical-summary-peek', () => ({
  useMedicalSummaryPeek: () => null,
}))

jest.mock('@/src/application/providers/language.provider', () => ({
  useLanguage: () => ({
    locale: 'zh-TW',
    t: { ipsExport: { inferredProblems: { summaryImported: '已帶入（{count} 項）' } } },
  }),
}))

jest.mock('sonner', () => ({ toast: { success: jest.fn(), info: jest.fn(), warning: jest.fn(), error: jest.fn() } }))

jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({
  usePatientQuery: () => ({ data: SYNTHETIC_PATIENT }),
}))

jest.mock('@/src/application/hooks/clinical-data/use-clinical-data-query.hook', () => ({
  useClinicalDataQuery: () => ({
    data: {
      conditions: [],
      medications: [],
      allergies: [],
      observations: [],
      vitalSigns: [],
      diagnosticReports: [],
      procedures: [],
      encounters: [],
      documentReferences: [
        {
          id: 'doc-synth-1',
          date: '2025-04-01',
          type: { coding: [{ code: '18842-5', display: 'Discharge summary' }] },
          content: [{ attachment: { contentType: 'text/plain', data: b64(SYNTHETIC_DISCHARGE) } }],
        },
        {
          id: 'doc-synth-latin',
          date: '2025-04-02',
          type: { coding: [{ code: '18842-5', display: 'Discharge summary' }] },
          content: [{ attachment: { contentType: 'text/plain', data: b64(SYNTHETIC_LATIN_NAME_LINES) } }],
        },
      ],
      compositions: [
        {
          id: 'comp-synth-1',
          date: '2025-05-01',
          section: [{ title: 'Diagnosis', text: { div: `<div>${SYNTHETIC_COMPOSITION}</div>` } }],
        },
        {
          id: 'comp-synth-short-address',
          date: '2025-05-02',
          section: [{ title: 'Course', text: { div: SYNTHETIC_SHORT_ADDRESS } }],
        },
        {
          id: 'comp-synth-long-address',
          date: '2025-05-03',
          section: [{ title: 'Course', text: { div: SYNTHETIC_LONG_ADDRESS } }],
        },
        {
          id: 'comp-synth-nested-name',
          date: '2025-05-04',
          section: [{ title: 'Identity', text: { div: SYNTHETIC_NESTED_NAME } }],
        },
        {
          id: 'comp-synth-nested-address',
          date: '2025-05-05',
          section: [{ title: 'Course', text: { div: SYNTHETIC_NESTED_ADDRESS } }],
        },
        {
          id: 'comp-synth-table',
          date: '2025-05-06',
          section: [{ title: 'Identity', text: { div: SYNTHETIC_TABLE_FIELDS } }],
        },
        {
          id: 'comp-synth-header-row',
          date: '2025-05-07',
          section: [{ title: 'Identity', text: { div: SYNTHETIC_HEADER_ROW_TABLE } }],
        },
        {
          id: 'comp-synth-header-colon',
          date: '2025-05-08',
          section: [{ title: 'Identity', text: { div: SYNTHETIC_HEADER_COLON_TABLE } }],
        },
        {
          id: 'comp-synth-colspan-title',
          date: '2025-05-09',
          section: [{ title: 'Summary', text: { div: SYNTHETIC_COLSPAN_TITLE_TABLE } }],
        },
        {
          id: 'comp-synth-header-note',
          date: '2025-05-10',
          section: [{ title: 'Identity', text: { div: SYNTHETIC_HEADER_NOTE_TABLE } }],
        },
        {
          id: 'comp-synth-bold-header',
          date: '2025-05-11',
          section: [{ title: 'Identity', text: { div: SYNTHETIC_BOLD_HEADER_TABLE } }],
        },
        {
          id: 'comp-synth-adjacent-tables',
          date: '2025-05-12',
          section: [{ title: 'Identity', text: { div: SYNTHETIC_ADJACENT_TABLES } }],
        },
        {
          id: 'comp-synth-title-then-header',
          date: '2025-05-13',
          section: [{ title: 'Identity', text: { div: SYNTHETIC_TITLE_THEN_HEADER_TABLE } }],
        },
        {
          id: 'comp-synth-colspan-name',
          date: '2025-05-14',
          section: [{ title: 'Identity', text: { div: SYNTHETIC_COLSPAN_NAME_TABLE } }],
        },
        {
          id: 'comp-synth-self-closing',
          date: '2025-05-15',
          section: [{ title: 'Identity', text: { div: SYNTHETIC_SELF_CLOSING_CELL_TABLE } }],
        },
        {
          id: 'comp-synth-split-name',
          date: '2025-05-16',
          section: [{ title: 'Identity', text: { div: SYNTHETIC_SPLIT_NAME } }],
        },
        {
          id: 'comp-synth-blank-address',
          date: '2025-05-17',
          section: [{ title: 'Course', text: { div: SYNTHETIC_BLANK_ADDRESS_TABLE } }],
        },
        {
          id: 'comp-synth-caption',
          date: '2025-05-18',
          section: [{ title: 'Summary', text: { div: SYNTHETIC_CAPTION_TABLE } }],
        },
      ],
      immunizations: [],
      consents: [],
      devices: [],
      carePlans: [],
    },
  }),
}))

jest.mock('@/src/application/stores/ai-config.store', () => ({
  useAiConfigStore: Object.assign(jest.fn(), {
    getState: () => mockAiConfigState,
    subscribe: () => () => undefined,
  }),
  useAllApiKeys: () => mockAiConfigState,
}))

jest.mock('@/src/infrastructure/ai/services/ai.service', () => ({
  AiService: jest.fn().mockImplementation(() => ({})),
}))
jest.mock('@/src/core/use-cases/ai/query-ai.use-case', () => ({
  QueryAiUseCase: jest.fn().mockImplementation(() => ({ execute: mockQuery })),
}))
jest.mock('@/src/infrastructure/ai/streaming/stream-orchestrator', () => ({
  StreamOrchestrator: jest.fn().mockImplementation(() => ({ stream: jest.fn() })),
}))

function payloadText(callIndex: number): string {
  const request = mockQuery.mock.calls[callIndex][0] as {
    messages: Array<{ role: string; content: string }>
  }
  return request.messages.map((m) => m.content).join('\n')
}

function expectMaskedPayload(text: string) {
  for (const identifier of IDENTIFIERS) {
    expect(text).not.toContain(identifier)
  }
  expect(text).toContain('[已遮蔽]')
  for (const clinical of CLINICAL_KEPT) {
    expect(text).toContain(clinical)
  }
}

const unavailableService = () =>
  new APICallError({
    message: 'Service Unavailable',
    url: 'https://whisper.example/v1/chat/completions',
    requestBodyValues: {},
    statusCode: 503,
    responseBody: '{}',
  })

const originalEnv = { ...process.env }

beforeEach(() => {
  process.env.NEXT_PUBLIC_INTRANET_AI_ORIGIN = 'https://ai-vghtpe.mediprisma.tw'
  window.history.replaceState({}, '', '/app/?site=vghtpe')
  mockQuery.mockReset()
  resetHospitalModelAvailability()
})

afterEach(() => {
  process.env = { ...originalEnv }
  window.history.replaceState({}, '', '/')
})

describe('IPS problem inference — outbound identifier masking', () => {
  it('masks identifiers in the primary model request and keeps clinical text', async () => {
    mockQuery.mockResolvedValue({ text: CANNED_LLM_RESPONSE, metadata: {} })
    const { result } = renderHook(() => useInferredProblems())

    await act(async () => {
      await result.current.run()
    })

    expect(result.current.status).toBe('ready')
    expect(mockQuery).toHaveBeenCalledTimes(1)
    expectMaskedPayload(payloadText(0))
  })

  it('masks identifiers in the Luna fallback request after the hospital model fails', async () => {
    mockQuery
      .mockRejectedValueOnce(unavailableService())
      .mockResolvedValueOnce({ text: CANNED_LLM_RESPONSE, metadata: {} })
    const { result } = renderHook(() => useInferredProblems())

    await act(async () => {
      await result.current.run()
    })

    expect(result.current.status).toBe('ready')
    expect(mockQuery).toHaveBeenCalledTimes(2)
    expect(mockQuery.mock.calls[0][0].intranetOnly).toBeUndefined()
    expect(mockQuery.mock.calls[1][0]).toMatchObject({
      modelId: 'gpt-6-luna',
      intranetOnly: true,
    })
    expectMaskedPayload(payloadText(0))
    expectMaskedPayload(payloadText(1))
  })
})
