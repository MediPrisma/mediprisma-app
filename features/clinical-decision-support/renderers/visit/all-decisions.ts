/**
 * 「全部」: today's decisions of every disease page with a decision map, in
 * one list (owner 2026-12-01, #695). Each pack keeps its own queue, its order
 * and its limit; this file only puts the packs' rows side by side — safety
 * first, then what to confirm, then what to decide — and shows a question two
 * pages share (HF DP-14 is AF DP-07) once, under the store key both pages
 * write. Nothing clinical is decided here.
 *
 * A page whose disease the record holds nothing of (`stage` 'none') is left
 * out of every part of the list and of every count (owner 2026-12-02, #705):
 * its questions are the page's way in for a clinician who wants to declare the
 * disease, with no clue in the record to show, so they belong on that page
 * alone — as the clinic assistant leaves them out of its draft.
 */
import type { PhysicianDecisionMap } from '../../stores/physician-decisions.store'
import type { DecisionPointView, VisitDecisionModel } from '../../types'
import {
  buildQueueRows,
  pointSteps,
  queuedPointDps,
  visitDecisionKey,
  type QueueRow,
} from './visit-decisions'

/** One disease page's model, in the order the switcher lists the pages. */
export interface AllDecisionsPack {
  packId: string
  packVersion: string
  model: VisitDecisionModel
}

export type AllDecisionsSection = 'safety' | 'confirm' | 'act'

export const ALL_DECISIONS_SECTIONS: readonly AllDecisionsSection[] = ['safety', 'confirm', 'act']

/** One row of the list: the first page's row, and every page that shows it. */
export interface AllDecisionsItem {
  key: string
  section: AllDecisionsSection
  row: QueueRow
  /** The page whose row this is: its version is recorded, its rows say what a decision takes with it. */
  pack: AllDecisionsPack
  rows: readonly QueueRow[]
  /** Every page that shows this question, with its own copy of the point. */
  sources: readonly { packId: string; point: DecisionPointView }[]
}

/** A point folded into the 「等資料」 or 「目前不需處理」 line, with each page's own copy. */
export interface AllDecisionsLine {
  key: string
  sources: readonly { packId: string; point: DecisionPointView }[]
}

export interface AllDecisions {
  items: AllDecisionsItem[]
  waiting: AllDecisionsLine[]
  done: AllDecisionsLine[]
  /** Undecided rows per page, as that page's own queue counts them. */
  open: Readonly<Record<string, number>>
}

/**
 * A page's rows: its queue, then any safety point the queue left out — a
 * safety item is never held back by the queue's limit — and any point decided
 * today that its decision took out of the queue (AF DP-01 once the diagnosis
 * is answered), so the row keeps its decision and its 「改」.
 */
function rowsOf(model: VisitDecisionModel, decisions: PhysicianDecisionMap | undefined, now: Date): QueueRow[] {
  const rows = buildQueueRows(model, decisions, now)
  const queued = queuedPointDps(rows)
  for (const point of model.points) {
    if (point.actions.length === 0 || queued.has(point.dp)) continue
    if (point.state !== 'safety' && !pointSteps(point, decisions, now).some((step) => step.decision)) continue
    const steps = pointSteps(point, decisions, now)
    const current = steps.find((step) => !step.decision)
    rows.push({ key: visitDecisionKey(point), steps, ...(current ? { current } : {}), safety: point.state === 'safety' })
  }
  return rows
}

function sectionOf(row: QueueRow): AllDecisionsSection {
  const point = (row.current ?? row.steps[0]).point
  if (row.safety || point.state === 'safety') return 'safety'
  return point.state === 'confirm' || point.state === 'ask' ? 'confirm' : 'act'
}

export function buildAllDecisions(
  packs: readonly AllDecisionsPack[],
  decisions: PhysicianDecisionMap | undefined,
  now: Date,
): AllDecisions {
  const items = new Map<string, AllDecisionsItem>()
  const open: Record<string, number> = {}
  const covered = new Set<string>()
  const listed = packs.filter((pack) => pack.model.stage !== 'none')
  for (const pack of packs) if (!listed.includes(pack)) open[pack.packId] = 0
  for (const pack of listed) {
    const rows = rowsOf(pack.model, decisions, now)
    open[pack.packId] = rows.filter((row) => row.current).length
    for (const dp of queuedPointDps(rows)) covered.add(`${pack.packId}|${dp}`)
    for (const row of rows) {
      const source = { packId: pack.packId, point: row.steps[0].point }
      const seen = items.get(row.key)
      if (seen) {
        if (!seen.sources.some((item) => item.packId === pack.packId)) items.set(row.key, { ...seen, sources: [...seen.sources, source] })
        continue
      }
      items.set(row.key, { key: row.key, section: sectionOf(row), row, pack, rows, sources: [source] })
    }
  }
  const lines = (state: DecisionPointView['state']): AllDecisionsLine[] => {
    const found = new Map<string, AllDecisionsLine>()
    for (const pack of listed) {
      for (const point of pack.model.points) {
        const key = visitDecisionKey(point)
        if (point.state !== state || covered.has(`${pack.packId}|${point.dp}`) || items.has(key)) continue
        const seen = found.get(key)
        const source = { packId: pack.packId, point }
        found.set(key, seen
          ? { ...seen, sources: seen.sources.some((item) => item.packId === pack.packId) ? seen.sources : [...seen.sources, source] }
          : { key, sources: [source] })
      }
    }
    return [...found.values()]
  }
  const ordered = ALL_DECISIONS_SECTIONS.flatMap((section) => [...items.values()].filter((item) => item.section === section))
  return { items: ordered, waiting: lines('waiting'), done: lines('done'), open }
}
