/**
 * 「全部」 (#695): every decision-map page's decisions for today in one list —
 * safety, then what to confirm, then what to decide; a question two pages
 * show once; a decided row kept in place.
 */
import { buildAllDecisions, type AllDecisionsLine, type AllDecisionsPack } from '@/features/clinical-decision-support/renderers/visit/all-decisions'
import { visitDecisionKey } from '@/features/clinical-decision-support/renderers/visit/visit-decisions'
import type { PhysicianDecisionMap } from '@/features/clinical-decision-support/stores/physician-decisions.store'
import type { DecisionPointView, VisitDecisionModel } from '@/features/clinical-decision-support/types'
import { action, point } from './visit-model.fixtures'

const NOW = new Date('2026-12-02T09:00:00+08:00')

function model(packId: string, source: string, queue: string[], points: DecisionPointView[]): VisitDecisionModel {
  return { packId, source, stage: 'follow-up', triggers: [], headline: '', keyValues: [], asks: [], queue, points, coverage: { total: points.length, included: points.length } }
}

function pack(packId: string, source: string, queue: string[], points: DecisionPointView[]): AllDecisionsPack {
  return { packId, packVersion: '1.0.0', model: model(packId, source, queue, points.map((item) => ({ ...item, source: item.source === 'hf' ? source : item.source }))) }
}

const yes = action('start', '開始', 'prescribed', { primary: true })
const no = action('defer', '暫緩', 'deferred')

// The question HF DP-14 and AF DP-07 both show: one decision, the AF pack's.
const oacOnAf = point({ dp: 'DP-07', label: '抗凝', state: 'act', source: 'af', decisionId: 'af-oac-whether', headline: '開始抗凝？', actions: [yes, no] })
const oacOnHf = point({ dp: 'DP-14', label: '抗凝', state: 'act', source: 'af', decisionId: 'af-oac-whether', headline: '開始抗凝？', actions: [yes, no] })

function packs(): AllDecisionsPack[] {
  return [
    pack('heart-failure', 'hf', ['DP-08', 'DP-14', 'DP-34'], [
      point({ dp: 'DP-08', label: 'MRA', state: 'act', headline: '開始 MRA？', actions: [yes, no] }),
      oacOnHf,
      point({ dp: 'DP-34', label: 'HFpEF', state: 'confirm', headline: '確認 HFpEF？', actions: [action('confirm', '確認', 'reviewed'), no] }),
      point({ dp: 'DP-09', label: '劑量', state: 'waiting', headline: '等腎功能' }),
      point({ dp: 'DP-10', label: 'SGLT2i', state: 'done', headline: '已在用 SGLT2i' }),
    ]),
    pack('atrial-fibrillation', 'af', ['DP-07'], [
      oacOnAf,
      // A safety point the queue's limit left out still heads the list.
      point({ dp: 'DP-02', label: '出血', state: 'safety', source: 'af', headline: '停 NSAID？', actions: [action('stop', '停用', 'held', { primary: true }), no] }),
    ]),
  ]
}

function decided(key: string, actionId: string, label: string): PhysicianDecisionMap {
  return { [key]: { decision: 'prescribed', reasons: [], recordedAt: NOW.toISOString(), packVersion: '1.0.0', actionId, actionLabel: label } }
}

describe('buildAllDecisions', () => {
  it('lists safety, then what to confirm, then what to decide, each page in its own queue order', () => {
    const all = buildAllDecisions(packs(), {}, NOW)
    expect(all.items.map((item) => [item.section, item.row.steps[0].point.dp])).toEqual([
      ['safety', 'DP-02'],
      ['confirm', 'DP-34'],
      ['act', 'DP-08'],
      ['act', 'DP-14'],
    ])
  })

  it('shows a question two pages share once, naming both pages', () => {
    const all = buildAllDecisions(packs(), {}, NOW)
    const oac = all.items.filter((item) => item.key === visitDecisionKey(oacOnAf))
    expect(oac).toHaveLength(1)
    expect(oac[0].sources.map((source) => source.packId)).toEqual(['heart-failure', 'atrial-fibrillation'])
    // Each page's tag leads to that page's own copy of the point.
    expect(oac[0].sources.map((source) => source.point.dp)).toEqual(['DP-14', 'DP-07'])
  })

  it('keeps a safety point the queue left out, whatever the queue limit', () => {
    const all = buildAllDecisions(packs(), {}, NOW)
    const safety = all.items.find((item) => item.section === 'safety')
    expect(safety?.row.current?.point.headline).toBe('停 NSAID？')
    expect(safety?.row.safety).toBe(true)
  })

  it('keeps a decided row in place, folded to its decision, and opens it again once taken back', () => {
    const key = visitDecisionKey(oacOnAf)
    const after = buildAllDecisions(packs(), decided(key, 'start', '開始'), NOW)
    const row = after.items.find((item) => item.key === key)
    expect(row?.row.current).toBeUndefined()
    expect(row?.row.steps[0].decision?.record.actionLabel).toBe('開始')
    expect(after.items.map((item) => item.key)).toEqual(buildAllDecisions(packs(), {}, NOW).items.map((item) => item.key))

    const undone = buildAllDecisions(packs(), {}, NOW).items.find((item) => item.key === key)
    expect(undone?.row.current?.point.dp).toBe('DP-14')
  })

  it('counts what is left per page, a shared question on each page that shows it', () => {
    expect(buildAllDecisions(packs(), {}, NOW).open).toEqual({ 'heart-failure': 3, 'atrial-fibrillation': 2 })
    const key = visitDecisionKey(oacOnAf)
    expect(buildAllDecisions(packs(), decided(key, 'start', '開始'), NOW).open).toEqual({ 'heart-failure': 2, 'atrial-fibrillation': 1 })
  })

  it('folds what waits and what was settled before into their own lines', () => {
    const all = buildAllDecisions(packs(), {}, NOW)
    const shown = (line: AllDecisionsLine) => line.sources.map((source) => [source.packId, source.point.dp])
    expect(all.waiting.map(shown)).toEqual([[['heart-failure', 'DP-09']]])
    expect(all.done.map(shown)).toEqual([[['heart-failure', 'DP-10']]])
  })

  it('keeps each page’s own point on a folded line two pages share, for its tag to lead there', () => {
    const waitHf = point({ dp: 'DP-20', label: '劑量', state: 'waiting', source: 'af', decisionId: 'af-oac-dose', headline: '等上一步' })
    const waitAf = point({ dp: 'DP-09', label: '劑量', state: 'waiting', source: 'af', decisionId: 'af-oac-dose', headline: '等上一步' })
    const [hf, af] = packs()
    const all = buildAllDecisions([
      { ...hf, model: { ...hf.model, points: [...hf.model.points.filter((item) => item.dp !== 'DP-09'), waitHf] } },
      { ...af, model: { ...af.model, points: [...af.model.points, waitAf] } },
    ], {}, NOW)
    expect(all.waiting.map((line) => line.sources.map((source) => [source.packId, source.point.dp]))).toEqual([
      [['heart-failure', 'DP-20'], ['atrial-fibrillation', 'DP-09']],
    ])
  })

  it('keeps a row its decision took out of the queue, decided, so it can still be changed', () => {
    // AF DP-01: the diagnosis answered, the pack no longer queues it.
    const diagnosis = point({ dp: 'DP-01', label: '診斷', state: 'confirm', source: 'af', headline: 'AF 還是 AFL？', actions: [action('af', 'AF', 'reviewed'), action('afl', 'AFL', 'reviewed')] })
    const before = buildAllDecisions([pack('atrial-fibrillation', 'af', ['DP-01'], [diagnosis])], {}, NOW)
    expect(before.items.map((item) => [item.section, item.key, Boolean(item.row.current)])).toEqual([['confirm', visitDecisionKey(diagnosis), true]])

    const answered = { ...diagnosis, state: 'done' as const }
    const after = buildAllDecisions([pack('atrial-fibrillation', 'af', [], [answered])], decided(visitDecisionKey(diagnosis), 'af', 'AF'), NOW)
    expect(after.items).toHaveLength(1)
    expect(after.items[0].row.current).toBeUndefined()
    // Not a safety row: the view keeps it in the group it was shown in.
    expect(after.items[0].row.safety).toBe(false)
    expect(after.items[0].section).not.toBe('safety')
    expect(after.items[0].row.steps[0].decision?.record.actionLabel).toBe('AF')
    expect(after.done).toEqual([])
    expect(after.open).toEqual({ 'atrial-fibrillation': 0 })
  })

  // #705: 「又沒診斷碼也沒有EKG證據，為什麼會出現詢問AF or AFL?」
  it('leaves out a page whose disease the record does not hold, from every part and every count', () => {
    const entry = point({ dp: 'DP-01', label: '診斷', state: 'act', source: 'af', headline: '診斷：AF 還是 AFL？', actions: [action('af', 'AF', 'reviewed'), action('afl', 'AFL', 'reviewed')] })
    const waits = point({ dp: 'DP-09', label: '劑量', state: 'waiting', source: 'af', headline: '等上一步' })
    const settled = point({ dp: 'DP-03', label: '篩檢', state: 'done', source: 'af', headline: '已篩檢' })
    const [hf] = packs()
    const none = pack('atrial-fibrillation', 'af', ['DP-01'], [entry, waits, settled])
    const all = buildAllDecisions([hf, { ...none, model: { ...none.model, stage: 'none' } }], {}, NOW)
    const packIds = [...all.items.flatMap((item) => item.sources), ...all.waiting.flatMap((line) => line.sources), ...all.done.flatMap((line) => line.sources)]
      .map((source) => source.packId)
    expect(packIds).not.toContain('atrial-fibrillation')
    expect(all.open).toEqual({ 'heart-failure': 3, 'atrial-fibrillation': 0 })
  })

  it('lists a suspected disease with the clues that raised it', () => {
    const clue = { label: '心電圖', date: '2026-11-20', text: 'atrial flutter with variable block', certainty: 'suspected' as const, source: { resourceType: 'DiagnosticReport', resourceId: 'ecg-1' } }
    const entry = point({ dp: 'DP-01', label: '診斷', state: 'act', source: 'af', headline: '疑似：AF 還是 AFL？', actions: [action('af', 'AF', 'reviewed')] })
    const suspected = pack('atrial-fibrillation', 'af', ['DP-01'], [{ ...entry, evidenceRows: [clue] }])
    const all = buildAllDecisions([{ ...suspected, model: { ...suspected.model, stage: 'suspected' } }], {}, NOW)
    expect(all.items.map((item) => item.row.steps[0].point.evidenceRows)).toEqual([[clue]])
    expect(all.open).toEqual({ 'atrial-fibrillation': 1 })
  })
})
