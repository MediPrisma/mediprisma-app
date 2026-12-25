"use client"

// A month-scaled strip of the visits in range. Outpatient / emergency visits
// are dots; an inpatient stay with a discharge date is a bar spanning its
// period. Clicking a marker selects the matching row below; the row whose
// detail is open on the right (`activeId`) marks its dot too. Each marker is a
// 24px transparent button around the visible 10px dot so it is easy to hit.
import { useState } from 'react'
import { useLanguage } from '@/src/application/providers/language.provider'
import { cn } from '@/src/shared/utils/cn.utils'
import { formatDate } from '@/src/shared/utils/date.utils'
import type { OverviewVisitItem } from '../hooks/useOverviewData'
import {
  monthTicks,
  toDayKey,
  windowOffsetPercent,
  type OverviewWindow,
} from '../utils/overview-selectors'

const DOT_TONE: Record<string, string> = {
  emergency: 'bg-red-600 dark:bg-clinical-abnormal',
  inpatient: 'bg-blue-700 dark:bg-blue-400',
  default: 'bg-emerald-700 dark:bg-emerald-400',
}

export function VisitTimeline({
  items,
  window,
  selectedId,
  activeId = null,
  onSelect,
  compact = false,
}: {
  items: OverviewVisitItem[]
  window: OverviewWindow
  selectedId: string | null
  activeId?: string | null
  onSelect: (visitId: string | null) => void
  compact?: boolean
}) {
  const { t, locale } = useLanguage()
  const ticks = monthTicks(window)
  const lineTop = compact ? 18 : 24
  const badges = t.visitHistory.badges as Record<string, string>
  const [hoverId, setHoverId] = useState<string | null>(null)
  const labelFor = (item: OverviewVisitItem) => t.overview.visits.timelineTitle
    .replace('{type}', badges[item.visit.type] ?? badges.other)
    .replace('{date}', formatDate(item.visit.date, locale))

  // Hit areas of close markers overlap, so a pointer click goes to the marker
  // whose visible dot / bar is nearest the pointer, not to whichever button
  // happens to be on top. Keyboard activation keeps the focused marker.
  const spans = items.flatMap((item) => {
    const startDay = toDayKey(item.visit.date)
    const endDay = toDayKey(item.visit.endDate)
    const left = windowOffsetPercent(
      startDay && startDay >= window.startDay ? startDay : window.startDay,
      window,
    )
    if (left === undefined) return []
    const isStay = item.visit.type === 'inpatient' && !!endDay && !!startDay && endDay > startDay
    const right = isStay
      ? windowOffsetPercent(endDay! > window.endDay ? window.endDay : endDay!, window)
      : undefined
    return [{
      id: item.visit.id,
      left,
      right: right === undefined ? left : Math.max(left + 1.5, right),
      label: labelFor(item),
    }]
  })
  // The marker a pointer at this position acts on. The hover tooltip and the
  // click both use it, so the date shown is the visit that gets selected.
  const nearestId = (event: React.MouseEvent<HTMLButtonElement>, ownId: string) => {
    let targetId = ownId
    const strip = event.currentTarget.parentElement?.getBoundingClientRect()
    if (!strip || strip.width <= 0) return targetId
    const x = ((event.clientX - strip.left) / strip.width) * 100
    const distance = (span: { left: number; right: number }) =>
      x < span.left ? span.left - x : x > span.right ? x - span.right : 0
    const own = spans.find(span => span.id === ownId)
    let best = own ? distance(own) : Infinity
    for (const span of spans) {
      const d = distance(span)
      if (d < best) { best = d; targetId = span.id }
    }
    return targetId
  }
  const pick = (event: React.MouseEvent<HTMLButtonElement>, ownId: string) => {
    const targetId = event.detail > 0 ? nearestId(event, ownId) : ownId
    onSelect(selectedId === targetId ? null : targetId)
  }
  const hover = (event: React.MouseEvent<HTMLButtonElement>, ownId: string) => {
    const targetId = nearestId(event, ownId)
    if (targetId !== hoverId) setHoverId(targetId)
  }
  const hoverLabel = spans.find(span => span.id === hoverId)?.label

  return (
    <div
      className="relative isolate shrink-0"
      style={{ height: compact ? 32 : 44 }}
      role="group"
      aria-label={t.overview.visits.timelineLabel}
      onMouseLeave={() => setHoverId(null)}
    >
      {ticks.map((tick) => {
        const left = windowOffsetPercent(tick.day, window)
        if (left === undefined) return null
        return (
          <span
            key={tick.day}
            aria-hidden="true"
            className={cn(
              'absolute -translate-x-1/2 whitespace-nowrap text-muted-foreground',
              compact ? 'text-[0.5625rem]' : 'text-[0.625rem]',
            )}
            style={{ left: `${left}%`, top: 0 }}
          >
            {locale === 'zh-TW' ? `${tick.month}月` : `${tick.month}`}
          </span>
        )
      })}
      <span
        aria-hidden="true"
        className="absolute inset-x-0 h-px bg-border"
        style={{ top: lineTop }}
      />
      {items.map((item) => {
        const startDay = toDayKey(item.visit.date)
        const endDay = toDayKey(item.visit.endDate)
        const left = windowOffsetPercent(
          startDay && startDay >= window.startDay ? startDay : window.startDay,
          window,
        )
        if (left === undefined) return null
        const isStay = item.visit.type === 'inpatient'
          && !!endDay && !!startDay && endDay > startDay
        const right = isStay
          ? windowOffsetPercent(endDay! > window.endDay ? window.endDay : endDay!, window)
          : undefined
        const selected = selectedId === item.visit.id
        const pressed = selected || activeId === item.visit.id
        const label = labelFor(item)
        const tone = DOT_TONE[item.visit.type] ?? DOT_TONE.default
        // Emergency / inpatient markers sit above outpatient dots where they
        // overlap; the pressed one sits above all.
        const layer = pressed
          ? 'z-20'
          : item.visit.type === 'emergency' || item.visit.type === 'inpatient' ? 'z-10' : 'z-0'
        const buttonClass = cn(
          'group absolute flex h-[24px] cursor-pointer items-center justify-center rounded-full focus-visible:outline-none',
          layer,
        )
        const markClass = cn(
          'pointer-events-none rounded-full group-focus-visible:ring-2 group-focus-visible:ring-primary/50',
          pressed && 'ring-2 ring-primary/60',
        )

        if (isStay && right !== undefined) {
          return (
            <button
              key={item.visit.id}
              type="button"
              title={hoverLabel ?? label}
              aria-label={label}
              aria-pressed={pressed}
              onMouseMove={(event) => hover(event, item.visit.id)}
              onClick={(event) => pick(event, item.visit.id)}
              className={buttonClass}
              style={{
                left: `${left}%`,
                width: `${Math.max(1.5, right - left)}%`,
                top: lineTop - 12,
              }}
            >
              <span aria-hidden="true" className={cn(markClass, 'h-2 w-full', DOT_TONE.inpatient)} />
            </button>
          )
        }

        return (
          <button
            key={item.visit.id}
            type="button"
            title={hoverLabel ?? label}
            aria-label={label}
            aria-pressed={pressed}
            onMouseMove={(event) => hover(event, item.visit.id)}
            onClick={(event) => pick(event, item.visit.id)}
            className={cn(buttonClass, 'w-[24px] -translate-x-1/2')}
            style={{ left: `${left}%`, top: lineTop - 12 }}
          >
            <span aria-hidden="true" className={cn(markClass, 'h-2.5 w-2.5', tone)} />
          </button>
        )
      })}
    </div>
  )
}
