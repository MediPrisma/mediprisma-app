"use client"

import type { DecisionPointView, VisitAction } from '../../types'
import { BookChainDone, BookDecisionControls } from './BookDecisionControls'
import styles from './VisitBookLayout.module.css'
import { ALL_DECISIONS_SECTIONS, type AllDecisions, type AllDecisionsItem, type AllDecisionsLine, type AllDecisionsSection } from './all-decisions'
import type { QueueStep } from './visit-decisions'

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
export function AllDecisionsView({ all, missing = [], isEnglish, packLabel, onDecide, onClear, onJump, onOpen }: {
  all: AllDecisions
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
  const tags = (sources: readonly { packId: string; point: DecisionPointView }[]) => sources.map(({ packId, point }) => (
    <button key={packId} type="button" className={styles.allTag} onClick={() => onJump(packId, point)} data-all-jump={packId}>
      {packLabel(packId)}
    </button>
  ))
  const folded = (lines: readonly AllDecisionsLine[], title: string, id: string) => lines.length ? (
    <details className={styles.allFolded} data-all-folded={id}>
      <summary>{title} {lines.length}</summary>
      <ul>
        {lines.map((line) => (
          <li key={line.key}>
            {tags(line.sources)}
            <span>{line.sources[0].point.headline ?? line.sources[0].point.label}</span>
          </li>
        ))}
      </ul>
    </details>
  ) : null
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
          const items = all.items.filter((item) => item.section === section)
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
                      <span className={current ? styles.allHeadline : undefined}>{point.headline ?? point.label}</span>
                    </div>
                    {done.length ? <BookChainDone steps={done} isEnglish={isEnglish} {...(onClear ? { onClear: (step: QueueStep) => onClear(item, step) } : {})} /> : null}
                    {current ? (
                      <>
                        {current.point.why ? <p className={styles.why}>{current.point.why}</p> : null}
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
        {folded(all.waiting, isEnglish ? 'Waiting for data' : '等資料', 'waiting')}
        {folded(all.done, isEnglish ? 'Decided before' : '先前已決定', 'done')}
      </div>
    </div>
  )
}
