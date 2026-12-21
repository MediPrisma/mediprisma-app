"use client"

import { useState } from 'react'
import type { DecisionPointView, VisitAction } from '../../types'
import { BookChainDone, BookDecisionControls } from './BookDecisionControls'
import type { ResourceNavTarget } from '@/src/application/stores/resource-navigation.store'
import { EvidenceRows, MARK_WORDS, Mark, type BookMark } from './VisitBookLayout'
import styles from './VisitBookLayout.module.css'
import { ALL_DECISIONS_SECTIONS, type AllDecisions, type AllDecisionsItem, type AllDecisionsLine, type AllDecisionsSection } from './all-decisions'
import type { QueueStep } from './visit-decisions'
import { AssistantSafetyCard } from '@/features/assistant-safety/components/AssistantSafetyCard'
import type { AssistantSafetyItem } from '@/src/application/stores/assistant-safety.store'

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

/** The map's mark for a row: what its section says until it is decided, then 已定. */
function markOf(item: AllDecisionsItem, section: AllDecisionsSection): BookMark {
  if (!item.row.current) return 'done'
  return section === 'safety' ? 'safety' : section === 'confirm' ? 'ask' : 'act'
}

/**
 * Every disease page's decisions for today in one list (#695), drawn as the
 * decision map draws its rail (owner 2026-12-02: the CDSS pages' own look): one
 * line per decision — its mark, DP, name, the pages it comes from, its state —
 * opened in place to the page's own controls, recorded under the page's own
 * key. A decided row stays where it is, marked 已定, with 「改」 inside.
 */
export function AllDecisionsView({ all, missing = [], modules = new Map(), isEnglish, packLabel, onDecide, onClear, onJump, onOpen, onNavigate, assistantSafety = [], now = new Date() }: {
  all: AllDecisions
  /** The clinic assistant's AI reminders for this patient (#804): their own section, not counted as open. */
  assistantSafety?: readonly AssistantSafetyItem[]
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
  /** Opens a clue's record in the left panel. */
  onNavigate?: (target: ResourceNavTarget) => void
  now?: Date
}) {
  const open = all.items.filter((item) => item.row.current).length
  // A row stays in the group it was first shown in: an answer can take a point out of its
  // pack's queue (AF DP-01's diagnosis), and the decided row stays rather than moving.
  const [placed, setPlaced] = useState<Readonly<Record<string, AllDecisionsSection>>>({})
  const unplaced = all.items.filter((item) => !placed[item.key])
  if (unplaced.length) setPlaced({ ...placed, ...Object.fromEntries(unplaced.map((item) => [item.key, item.section])) })
  const sectionOf = (item: AllDecisionsItem) => placed[item.key] ?? item.section
  // Every row still to decide is open, as the clinic assistant lists them (owner 2026-12-02, #706: 「都展開不要自己一個
  // 一個點」); a decided row folds to its one line, which says what was chosen. A click on a line opens or folds it.
  const [toggled, setToggled] = useState<Readonly<Record<string, boolean>>>({})
  const isOpen = (item: AllDecisionsItem) => toggled[item.key] ?? Boolean(item.row.current)
  const [whyOpen, setWhyOpen] = useState<string | null>(null)
  const pages = (sources: readonly { packId: string }[]) => sources.map(({ packId }) => packLabel(packId)).join('・')
  // One line per sentence: two points that read the same (AF's 「已確診：篩檢收起供回顧」 on two
  // points) are one line with their pages, and a point with nothing to say is left out.
  const folded = (lines: readonly AllDecisionsLine[], title: string, id: string, mark: BookMark, named = false) => {
    const said = new Map<string, { key: string; dp: string; label?: string; text: string; sources: { packId: string; point: DecisionPointView }[] }>()
    for (const line of lines) {
      const point = line.sources[0].point
      const text = (unclipped(point.headline, point, modules, isEnglish) ?? point.label ?? '').trim()
      if (!text) continue
      const label = named ? point.label : undefined
      const seen = said.get(`${label ?? ''}|${text}`)
      if (seen) {
        for (const source of line.sources) if (!seen.sources.some((item) => item.packId === source.packId)) seen.sources.push(source)
      } else said.set(`${label ?? ''}|${text}`, { key: line.key, dp: point.dp, ...(label ? { label } : {}), text, sources: [...line.sources] })
    }
    return said.size ? (
      <details className={styles.mapSection} data-all-folded={id}>
        <summary className={`${styles.mapSectionHead} ${styles.allHead}`}>
          <span className={styles.mapName}>{title} {said.size}</span>
        </summary>
        <ul className={styles.mapLines}>
          {[...said.values()].map((line) => (
            <li key={line.key}>
              <div className={`${styles.mapLine} ${styles.allWrap}`} data-book-mark={mark}>
                <Mark mark={mark} />
                <span className={styles.mapDp}>{line.dp}</span>
                <span className={styles.allText}>{line.label ? <b>{line.label} </b> : null}{line.text}</span>
                {/* Each page's name leads to its own copy of the point. */}
                <span className={styles.allSrc}>
                  {line.sources.map(({ packId, point }) => (
                    <button key={packId} type="button" className={styles.allSrcLink} onClick={() => onJump(packId, point)} data-all-jump={packId}>{packLabel(packId)}</button>
                  ))}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </details>
    ) : null
  }
  const sections = new Map(all.items.map((item) => [item.key, sectionOf(item)]))
  return (
    <div className={`${styles.book} ${styles.inline} ${styles.allBook}`} data-testid="cdss-all-decisions">
      <nav className={styles.map} aria-label={isEnglish ? 'Every page’s decisions today' : '各疾病今天待決定'}>
        <div className={styles.mapHead}>
          <span className={styles.mapTitle}>{isEnglish ? 'To decide today' : '今天待決定'}</span>
          <span className={styles.mapCount}>{isEnglish ? `${open} open` : `${open} 待處理`}</span>
        </div>
        <div className={styles.legend} aria-hidden="true">
          <span><span className={styles.markSafety} />{isEnglish ? 'Safety' : '安全'}</span>
          <span><span className={styles.markAct} />{isEnglish ? 'To decide' : '待決定'}</span>
          <span><span className={styles.markAsk} />{isEnglish ? 'To confirm' : '待確認'}</span>
          <span><Mark mark="done" />{isEnglish ? 'Settled' : '已定'}</span>
        </div>
        <AssistantSafetyCard items={assistantSafety} isEnglish={isEnglish} onNavigate={onNavigate} className={styles.allAi} />
        {missing.length ? (
          <p className={styles.allMissing} data-all-missing="">
            {isEnglish ? 'Not built: ' : '未能整理：'}
            {missing.map((packId) => (
              <button key={packId} type="button" className={styles.change} onClick={() => onOpen(packId)} data-all-open={packId}>{packLabel(packId)}</button>
            ))}
          </p>
        ) : null}
        {open === 0 && !missing.length ? <p className={styles.allEmpty}>{isEnglish ? 'Nothing left to decide today' : '今天沒有待決定的項目'}</p> : null}
        {ALL_DECISIONS_SECTIONS.map((section) => {
          const items = all.items.filter((item) => sections.get(item.key) === section)
          if (!items.length) return null
          const left = items.filter((item) => item.row.current).length
          return (
            <section key={section} className={styles.mapSection} data-all-section={section}>
              <h3 className={`${styles.mapSectionHead} ${styles.allHead}`}>
                <span className={styles.mapName}>{sectionTitle(section, isEnglish)}</span>
                {left ? <span className={styles.mapPending}>{isEnglish ? `${left} open` : `${left} 待`}</span> : null}
              </h3>
              <ul className={styles.mapLines}>
                {items.map((item) => {
                  const current = item.row.current
                  const done = item.row.steps.filter((step) => step.decision)
                  const point = (current ?? item.row.steps[0]).point
                  const mark = markOf(item, section)
                  const expanded = isOpen(item)
                  const headline = unclipped(point.headline, point, modules, isEnglish)
                  const why = current?.point.why ? unclipped(current.point.why, current.point, modules, isEnglish) : undefined
                  return (
                    <li key={item.key} data-all-row={item.key}>
                      <button
                        type="button"
                        className={styles.mapLine}
                        data-book-mark={mark}
                        aria-expanded={expanded}
                        onClick={() => setToggled({ ...toggled, [item.key]: !expanded })}
                      >
                        <Mark mark={mark} />
                        <span className={styles.mapDp}>{point.dp}</span>
                        <span className={styles.mapLabel}>{point.label}</span>
                        <span className={styles.allSrc}>{pages(item.sources)}</span>
                        <span className={styles.mapNote}>{
                          // A decided row says what was chosen.
                          !current && done.length ? done[done.length - 1].decision?.record.actionLabel ?? (isEnglish ? MARK_WORDS.done.en : MARK_WORDS.done.zh)
                            : isEnglish ? MARK_WORDS[mark].en : MARK_WORDS[mark].zh
                        }</span>
                      </button>
                      {expanded ? (
                        <div className={styles.allDetail}>
                          {headline ? <p className={styles.question}>{headline}</p> : null}
                          {why ? (
                            <button type="button" className={whyOpen === item.key ? styles.allWhyOpen : styles.allWhy} onClick={() => setWhyOpen(whyOpen === item.key ? null : item.key)} aria-expanded={whyOpen === item.key}>
                              {why}
                            </button>
                          ) : null}
                          {current?.point.evidenceRows?.length ? <EvidenceRows rows={current.point.evidenceRows} isEnglish={isEnglish} now={now} onNavigate={onNavigate} /> : null}
                          {done.length ? <BookChainDone steps={done} isEnglish={isEnglish} {...(onClear ? { onClear: (step: QueueStep) => onClear(item, step) } : {})} /> : null}
                          {current ? (
                            <BookDecisionControls
                              point={current.point}
                              isEnglish={isEnglish}
                              safety={item.row.safety}
                              plainPrimary
                              {...(onDecide ? { onDecide: (action: VisitAction) => {
                                // The row follows its decision: open on the next step, folded once nothing is left.
                                setToggled(Object.fromEntries(Object.entries(toggled).filter(([key]) => key !== item.key)))
                                onDecide(item, current, action)
                                // A row folded by its last decision takes the button that had focus with it:
                                // focus goes to the row's line, which now says what was chosen.
                                requestAnimationFrame(() => {
                                  if (document.activeElement && document.activeElement !== document.body) return
                                  document.querySelector<HTMLElement>(`[data-all-row="${CSS.escape(item.key)}"] > button`)?.focus()
                                })
                              } } : {})}
                            />
                          ) : null}
                          <p className={styles.allPages}>
                            {item.sources.map(({ packId, point: source }) => (
                              <button key={packId} type="button" className={styles.change} onClick={() => onJump(packId, source)} data-all-jump={packId}>
                                {packLabel(packId)}
                              </button>
                            ))}
                          </p>
                        </div>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
        {folded(all.waiting, isEnglish ? 'Waiting for data' : '等資料', 'waiting', 'wait', true)}
        {/* The pack's own `done`: what it found needs nothing today, not a decision anyone recorded —
            today's decisions are rows above (owner 2026-12-02: 「目前不需處理」). */}
        {folded(all.done, isEnglish ? 'No action needed now' : '目前不需處理', 'done', 'info')}
      </nav>
    </div>
  )
}
