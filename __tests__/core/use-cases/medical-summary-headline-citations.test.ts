// 一句話摘要的出處 (owner, 2026-12-11): each problem the headline names opens
// its records; a missing or unmatched citation leaves that phrase plain and
// never costs the headline.
import {
  GenerateMedicalSummaryUseCase,
  buildSourceCatalog,
} from '@/src/core/use-cases/medical-summary/generate-medical-summary.use-case'
import { locateHeadlineCitations, splitHeadline } from '@/src/core/utils/headline-citations.utils'

const useCase = new GenerateMedicalSummaryUseCase()
const catalog = buildSourceCatalog({
  encounters: [{ id: 'enc-1', period: { start: '2026-06-12T09:00:00+08:00' }, serviceProvider: { display: '甲醫學中心' } }],
  medications: [],
  procedures: [],
  diagnosticReports: [{ id: 'rep-1', code: { text: 'HbA1c' }, effectiveDateTime: '2026-04-18' }],
  conditions: [{ id: 'cond-1', code: { text: '第2型糖尿病' }, recordedDate: '2023-07-01' }],
} as never)

describe('locateHeadlineCitations / splitHeadline', () => {
  const headline = '72M with T2DM, CKD stage 3 and AF, followed at 2 hospitals'

  it('finds each cited phrase in reading order and keeps the rest as plain text', () => {
    const segments = splitHeadline(headline, [
      { text: 'AF', sourceKeys: ['E2'] },
      { text: 'T2DM', sourceKeys: ['C1', 'L1'] },
    ])
    expect(segments.map((segment) => segment.text).join('')).toBe(headline)
    expect(segments.filter((segment) => segment.sourceKeys)).toEqual([
      { text: 'T2DM', sourceKeys: ['C1', 'L1'] },
      { text: 'AF', sourceKeys: ['E2'] },
    ])
  })

  it('skips a phrase the headline does not hold, or one with no keys, instead of failing', () => {
    const located = locateHeadlineCitations(headline, [
      { text: 'heart failure', sourceKeys: ['E1'] },
      { text: 'CKD stage 3', sourceKeys: [] },
      { text: 'ckd stage 3', sourceKeys: ['L1'] },
    ])
    expect(located).toEqual([{ start: 15, end: 26, text: 'CKD stage 3', sourceKeys: ['L1'] }])
    expect(splitHeadline(headline, undefined)).toEqual([{ text: headline }])
  })

  it('matches English phrases as whole words only, so a short name never takes part of a longer one', () => {
    // Guard (auto-review #766): "STEMI" inside "NSTEMI" linked the old NSTEMI
    // to the recent STEMI's record. Match whole words; do not loosen this.
    const segments = splitHeadline('Prior NSTEMI and recent STEMI', [
      { text: 'STEMI', sourceKeys: ['C1'] },
      { text: 'NSTEMI', sourceKeys: ['C2'] },
    ])
    expect(segments.filter((segment) => segment.sourceKeys)).toEqual([
      { text: 'NSTEMI', sourceKeys: ['C2'] },
      { text: 'STEMI', sourceKeys: ['C1'] },
    ])
    expect(locateHeadlineCitations('Cirrhosis with ascites', [{ text: 'AS', sourceKeys: ['C1'] }])).toEqual([])
    // Chinese next to English still matches.
    expect(locateHeadlineCitations('72歲男性T2DM', [{ text: 'T2DM', sourceKeys: ['C1'] }])).toHaveLength(1)
  })

  it('never overlaps two citations on the same characters', () => {
    const located = locateHeadlineCitations('糖尿病、糖尿病腎病變', [
      { text: '糖尿病腎病變', sourceKeys: ['L1'] },
      { text: '糖尿病', sourceKeys: ['C1'] },
    ])
    expect(located.map((citation) => [citation.start, citation.text])).toEqual([[0, '糖尿病'], [4, '糖尿病腎病變']])
  })
})

describe('overview module headlineSources', () => {
  it('drops a malformed entry and keeps the headline and the other entries', () => {
    const parsed = useCase.parseModuleResult('overview', JSON.stringify({
      headline: '72M with T2DM',
      headlineSources: [{ text: 'T2DM', sources: 'C1' }, { sources: ['L1'] }, 'T2DM', { text: '', sources: ['E1'] }],
      medicationEducation: [],
    }))
    expect(parsed?.headline).toBe('72M with T2DM')
    expect(parsed?.headlineSources).toEqual([{ text: 'T2DM', sources: ['C1'] }])
  })

  it('accepts an overview with no headlineSources at all', () => {
    const parsed = useCase.parseModuleResult('overview', JSON.stringify({ headline: '72M with T2DM', medicationEducation: [] }))
    expect(parsed?.headline).toBe('72M with T2DM')
  })

  it('asks for headlineSources in the overview schema', () => {
    const input = { clinicalContext: '[C1] 第2型糖尿病', catalog, locale: 'zh-TW' as const, audience: 'medical' as const }
    for (const messages of [
      useCase.buildModuleMessages(input, 'overview'),
      useCase.buildBatchModuleMessages(input),
      useCase.buildBatchModuleMessages({ ...input, harnessProfile: 'local-small' }),
      useCase.buildModuleMessages({ ...input, audience: 'patient' }, 'overview'),
    ]) {
      expect(messages.map((message) => message.content).join('\n')).toContain('"headlineSources"')
    }
  })
})

describe('finalizeResult headlineCitations', () => {
  it('keeps the citations found in the headline, resolves their keys, and drops the rest', () => {
    const result = useCase.finalizeResult({
      headline: '72M with T2DM, followed at 甲醫學中心',
      headlineSources: [
        { text: 'T2DM', sources: ['c1', 'L1'] },
        { text: 'heart failure', sources: ['E1'] },
        { text: '甲醫學中心', sources: ['Z9'] },
      ],
      medicationEducation: [],
      problems: [],
    }, catalog)

    expect(result.headlineCitations).toEqual([
      { text: 'T2DM', sourceKeys: ['C1', 'L1'] },
      { text: '甲醫學中心', sourceKeys: ['Z9'] },
    ])
    expect(result.sourceIndex).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'C1', verified: true }),
      expect.objectContaining({ key: 'Z9', verified: false }),
    ]))
    expect(result.sourceIndex.some((source) => source.key === 'E1')).toBe(false)
  })

  it('leaves a headline without citations exactly as before', () => {
    const result = useCase.finalizeResult({ headline: '72M with T2DM', medicationEducation: [], problems: [] }, catalog)
    expect(result.headline).toBe('72M with T2DM')
    expect(result.headlineCitations).toBeUndefined()
  })

  it('survives a card retry: the draft carries the citations back', () => {
    const first = useCase.finalizeResult({
      headline: '72M with T2DM',
      headlineSources: [{ text: 'T2DM', sources: ['C1'] }],
      medicationEducation: [],
      problems: [],
    }, catalog)
    const draft = useCase.createAiDraftFromResult(first)
    expect(useCase.finalizeResult(draft, catalog).headlineCitations).toEqual([{ text: 'T2DM', sourceKeys: ['C1'] }])
  })
})
