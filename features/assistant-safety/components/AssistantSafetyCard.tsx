"use client"

import { useState } from 'react'
import type { AssistantSafetyItem } from '@/src/application/stores/assistant-safety.store'
import type { ResourceNavTarget } from '@/src/application/stores/resource-navigation.store'
import styles from './AssistantSafetyCard.module.css'

/**
 * The 門診 AI 助理's AI reminders (#804, owner 2026-12-21), a card of its own: it works from its props
 * alone and styles itself, so it can be placed on any page (today, the top of 「全部」). It says where
 * the reminders come from, apart from the packs' 安全, and counts nothing as open. High
 * severity shows; medium and low wait behind one line the clinician opens. 「依據」 opens the lines
 * each rests on, as the imported record has them, or as the assistant gave them where it has not.
 */
export function AssistantSafetyCard({ items, isEnglish, onNavigate, className }: {
  items: readonly AssistantSafetyItem[]
  /** Where the page places it (margins); the card's own look needs none. */
  className?: string
  isEnglish: boolean
  onNavigate?: (target: ResourceNavTarget) => void
}) {
  const [othersOpen, setOthersOpen] = useState(false)
  const [groundsOpen, setGroundsOpen] = useState<ReadonlySet<number>>(new Set())
  if (!items.length) return null
  const indexed = items.map((item, index) => ({ item, index }))
  const high = indexed.filter(({ item }) => item.severity === 'high')
  const others = indexed.filter(({ item }) => item.severity !== 'high')
  const toggleGrounds = (index: number) => {
    const next = new Set(groundsOpen)
    if (next.has(index)) next.delete(index)
    else next.add(index)
    setGroundsOpen(next)
  }
  const severityWord = (severity: AssistantSafetyItem['severity']) => (
    severity === 'medium' ? (isEnglish ? 'Medium' : '中') : severity === 'low' ? (isEnglish ? 'Low' : '低') : null
  )
  const reminder = ({ item, index }: { item: AssistantSafetyItem; index: number }) => (
    <li key={index} className={styles.aiItem} data-ai-severity={item.severity}>
      <p className={styles.aiText}>
        <span className={styles.aiTag}>AI</span>
        {severityWord(item.severity) ? <span className={styles.aiLevel}>{severityWord(item.severity)}</span> : null}
        <span>{item.text}</span>
        {item.unchecked ? <span className={styles.aiUnchecked}>{isEnglish ? 'Grounds not checked' : '依據未核對'}</span> : null}
      </p>
      {item.why ? <p className={styles.aiWhy}>{item.why}</p> : null}
      {item.evidence.length ? (
        <>
          <button type="button" className={styles.aiGroundsToggle} aria-expanded={groundsOpen.has(index)} onClick={() => toggleGrounds(index)}>
            {isEnglish ? 'Grounds' : '依據'} {groundsOpen.has(index) ? '▴' : '▾'}
          </button>
          {groundsOpen.has(index) ? (
            <ul className={styles.aiGrounds}>
              {item.evidence.map((line, lineIndex) => (
                <li key={lineIndex}>
                  {line.record ? (
                    <button
                      type="button"
                      className={styles.aiRecord}
                      title={line.text}
                      onClick={() => onNavigate?.({ resourceType: line.record!.resourceType, resourceId: line.record!.resourceId, display: line.record!.label, ...(line.record!.date ? { date: line.record!.date } : {}) })}
                      disabled={!onNavigate}
                    >
                      {line.record.date ? <span className={styles.aiRecordDate}>{line.record.date}</span> : null}
                      {line.record.label}
                    </button>
                  ) : <span data-ai-ground="as-given">{line.text}</span>}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </li>
  )
  return (
    <section className={className ? `${styles.aiSection} ${className}` : styles.aiSection} data-testid="cdss-all-ai-safety" aria-label={isEnglish ? 'AI reminders from the clinic assistant' : '門診助理的 AI 提醒'}>
      <div className={styles.aiHead}>
        <span className={styles.aiTitle}>{isEnglish ? 'AI reminders' : 'AI 提醒'}</span>
        <span className={styles.aiFrom}>{isEnglish ? 'From the clinic assistant, not a guideline pack' : '來自門診助理，不是規則包'}</span>
      </div>
      {high.length ? <ul className={styles.aiList}>{high.map(reminder)}</ul> : null}
      {others.length ? (
        <>
          <button type="button" className={styles.aiOthers} aria-expanded={othersOpen} onClick={() => setOthersOpen(!othersOpen)} data-testid="cdss-all-ai-others">
            {othersOpen ? '▾' : '▸'} {isEnglish ? `Medium and low ${others.length}` : `中、低嚴重度 ${others.length}`}
          </button>
          {othersOpen ? <ul className={styles.aiList}>{others.map(reminder)}</ul> : null}
        </>
      ) : null}
    </section>
  )
}
