"use client"

import { useState } from 'react'
import type { DecisionPointView, VisitAction } from '../../types'
import { BookChainDone, BookDecisionControls } from './BookDecisionControls'
import styles from './VisitBookLayout.module.css'
import { ALL_DECISIONS_SECTIONS, type AllDecisions, type AllDecisionsItem, type AllDecisionsLine, type AllDecisionsSection } from './all-decisions'
import type { QueueStep } from './visit-decisions'

/** What a module offers to lengthen a line the pack clipped: its title, and what the record supports. */
export interface AllDecisionsModule {
  title: string
  evidenceTables?: readonly { items: readonly { label: { zh: string; en: string }; direction: string; value?: string }[] }[]
}

/**
 * The pack clips a point's headline to 24 and its line to 40 characters, with
 * 「…」, for the map's narrow cells. The list has room, and a clipped drug or
 * condition cannot be decided on (#695): the sentence the pack clipped is read
 * back whole from the module behind the point — its title, or what the record
 * supports — only where the clipped text is its start; otherwise left as is.
 */
export function unclipped(text: string | undefined, point: DecisionPointView, modules: ReadonlyMap<string, AllDecisionsModule>, isEnglish: boolean): string | undefined {
  if (!text?.endsWith('…')) return text
  const start = text.slice(0, -1)
  const candidates = point.moduleIds.flatMap((id) => {
    const card = modules.get(id)
    if (!card) return []
    const supports = (card.evidenceTables ?? []).flatMap((table) => table.items).filter((item) => item.direction === 'supports').map((item) => {
      const label = isEnglish ? item.label.en : item.label.zh
      const value = item.value?.includes('：') ? item.value.slice(item.value.lastIndexOf('：') + 1).trim() : item.value
      return value ? `${label} ${value}` : label
    })
    return [card.title, supports.join(isEnglish ? ', ' : '、')]
  })
  return candidates.find((candidate) => candidate.length > start.length && candidate.startsWith(start)) ?? text
}

function sectionTitle(section: AllDecisionsSection, isEnglish: boolean): string {
  switch (section) {
    case 'safety': return isEnglish ? 'Safety' : '安全'
    case 'confirm': return isEnglish ? 'Confirm first' : '先確認'
    case 'act': return isEnglish ? 'Decide today' : '今天決定'
  }
}

/**
 * Every disease page's decisions for today in one list (#695): the page's own
 * buttons, recorded under the page's own key, so a disease page shows the same
 * decision. A decided row folds to its line in place, with 「改」.
 */
export function AllDecisionsView({ all, missing = [], modules = new Map(), isEnglish, packLabel, onDecide, onClear, onJump, onOpen }: {
  all: AllDecisions
  /** The modules behind the points, by id, to read back what the pack clipped. */
  modules?: ReadonlyMap<string, AllDecisionsModule>
  /** Pages whose map could not be built: named, so the list never reads as complete without them. */
  missing?: readonly string[]
  isEnglish: boolean
  packLabel: (packId: string) => string
  onDecide?: (item: AllDecisionsItem, step: QueueStep, action: VisitAction) => void
  onClear?: (item: AllDecisionsItem, step: QueueStep) => void
  /** Opens that disease's page at the point. */
  onJump: (packId: string, point: DecisionPointView) => void
  /** Opens that disease's page. */
  onOpen: (packId: string) => void
}) {
  const open = all.items.filter((item) => item.row.current).length
  // A row stays in the group it was first shown in: an answer can take a point out of its
  // pack's queue (AF DP-01's diagnosis), and the decided row folds in place rather than moving.
  const [placed, setPlaced] = useState<Readonly<Record<string, AllDecisionsSection>>>({})
  const unplaced = all.items.filter((item) => !placed[item.key])
  if (unplaced.length) setPlaced({ ...placed, ...Object.fromEntries(unplaced.map((item) => [item.key, item.section])) })
  const sectionOf = (item: AllDecisionsItem) => placed[item.key] ?? item.section
  const sections = new Map(all.items.map((item) => [item.key, sectionOf(item)]))
  const tags = (sources: readonly { packId: string; point: DecisionPointView }[]) => sources.map(({ packId, point }) => (
    <button key={packId} type="button" className={styles.allTag} onClick={() => onJump(packId, point)} data-all-jump={packId}>
      {packLabel(packId)}
    </button>
  ))
  // A waiting line names its own point: the pack's sentence says only what it waits for (「等 DP-07」).
  // One line per sentence: two points that read the same (AF's 「已確診：篩檢收起供回顧」 on two
  // points) are one line with their pages' tags, and a point with nothing to say is left out.
  const folded = (lines: readonly AllDecisionsLine[], title: string, id: string, named = false) => {
    const said = new Map<string, { key: string; label?: string; text: string; sources: { packId: string; point: DecisionPointView }[] }>()
    for (const line of lines) {
      const point = line.sources[0].point
      const text = (unclipped(point.headline, point, modules, isEnglish) ?? point.label ?? '').trim()
      if (!text) continue
      const label = named ? point.label : undefined
      const seen = said.get(`${label ?? ''}|${text}`)
      if (seen) {
        for (const source of line.sources) if (!seen.sources.some((item) => item.packId === source.packId)) seen.sources.push(source)
      } else said.set(`${label ?? ''}|${text}`, { key: line.key, ...(label ? { label } : {}), text, sources: [...line.sources] })
    }
    return said.size ? (
      <details className={styles.allFolded} data-all-folded={id}>
        <summary>{title} {said.size}</summary>
        <ul>
          {[...said.values()].map((line) => (
            <li key={line.key}>
              {tags(line.sources)}
              <span className={styles.allText}>{line.label ? <b>{line.label} </b> : null}{line.text}</span>
            </li>
          ))}
        </ul>
      </details>
    ) : null
  }
  return (
    <div className={`${styles.book} ${styles.inline}`} data-testid="cdss-all-decisions">
      <div className={styles.sheet}>
        {missing.length ? (
          <p className={styles.allMissing} data-all-missing="">
            {isEnglish ? 'Not built: ' : '未能整理：'}
            {missing.map((packId) => (
              <button key={packId} type="button" className={styles.allTag} onClick={() => onOpen(packId)} data-all-open={packId}>{packLabel(packId)}</button>
            ))}
          </p>
        ) : null}
        {open === 0 && !missing.length ? <p className={styles.allEmpty}>{isEnglish ? 'Nothing left to decide today' : '今天沒有待決定的項目'}</p> : null}
        {ALL_DECISIONS_SECTIONS.map((section) => {
          const items = all.items.filter((item) => sections.get(item.key) === section)
          if (!items.length) return null
          const left = items.filter((item) => item.row.current).length
          return (
            <section key={section} className={styles.allSection} data-all-section={section}>
              <h3 className={styles.allHead}>{sectionTitle(section, isEnglish)}{left ? <span className={styles.allCount}>{left}</span> : null}</h3>
              {items.map((item) => {
                const current = item.row.current
                const done = item.row.steps.filter((step) => step.decision)
                const point = (current ?? item.row.steps[0]).point
                return (
                  <div key={item.key} className={styles.allRow} data-all-row={item.key} data-tone={current ? section : undefined}>
                    <div className={styles.allLine}>
                      {tags(item.sources)}
                      <span className={current ? `${styles.allText} ${styles.allHeadline}` : styles.allText}>{unclipped(point.headline, point, modules, isEnglish) ?? point.label}</span>
                    </div>
                    {done.length ? <BookChainDone steps={done} isEnglish={isEnglish} {...(onClear ? { onClear: (step: QueueStep) => onClear(item, step) } : {})} /> : null}
                    {current ? (
                      <>
                        {current.point.why ? <p className={styles.why}>{unclipped(current.point.why, current.point, modules, isEnglish)}</p> : null}
                        <BookDecisionControls
                          point={current.point}
                          isEnglish={isEnglish}
                          safety={item.row.safety}
                          plainPrimary
                          {...(onDecide ? { onDecide: (action: VisitAction) => onDecide(item, current, action) } : {})}
                        />
                      </>
                    ) : null}
                  </div>
                )
              })}
            </section>
          )
        })}
        {folded(all.waiting, isEnglish ? 'Waiting for data' : '等資料', 'waiting', true)}
        {/* The pack's own `done`: what it found needs nothing today, not a decision anyone recorded —
            today's decisions are rows above (owner 2026-12-02: 「目前不需處理」). */}
        {folded(all.done, isEnglish ? 'No action needed now' : '目前不需處理', 'done')}
      </div>
    </div>
  )
}
