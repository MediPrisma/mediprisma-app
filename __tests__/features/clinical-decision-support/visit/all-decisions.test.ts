/**
 * 「全部」 (#695): every decision-map page's decisions for today in one list —
 * safety, then what to confirm, then what to decide; a question two pages
 * show once; a decided row kept in place.
 */
import { buildAllDecisions, type AllDecisionsPack } from '@/features/clinical-decision-support/renderers/visit/all-decisions'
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
    expect(all.waiting.map((line) => [line.point.dp, line.packIds])).toEqual([['DP-09', ['heart-failure']]])
    expect(all.done.map((line) => [line.point.dp, line.packIds])).toEqual([['DP-10', ['heart-failure']]])
  })
})
