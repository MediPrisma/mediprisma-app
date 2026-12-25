// AnalyteTrendRow
// Renders one analyte's series of measurements within a single multi-day
// encounter (typical inpatient stay). Defaults to a compact summary line —
// title + count chip + first→last trend + abnormal flag — and expands to
// reveal each per-day value with full reference range. Replaces the flat
// "HB / HB / HB / HB" duplication that made multi-day labs unreadable.
//
// Only used when the parent visit is `isMultiDay`; single-day visits keep
// the existing flat EncounterObservationCard rendering.
"use client"

import { useState } from "react"
import { ChevronDown } from "lucide-react"
import { CompactLabResultRow } from "@/features/clinical-summary/components/CompactLabResultRow"
import { cn } from "@/src/shared/utils/cn.utils"
import { isAbnormalInterpretationLabel } from "@voho0000/clinical-lab-normalization/interpretation"
import type { EncounterObservation } from "./EncounterObservationCard"
import type { EncounterTestSeries } from "../hooks/useEncounterDetails"

interface AnalyteTrendRowProps {
  series: EncounterTestSeries
  /** Optional override: passed by tests / future callers that want to
   *  pre-expand a specific analyte (e.g. for a deep-link). */
  defaultExpanded?: boolean
}

/** Trim full ISO date to MM-DD for compact in-row display. The visit header
 *  already shows the period, so the year is redundant context. */
function shortDate(iso?: string): string {
  if (!iso) return ''
  // ISO prefix is YYYY-MM-DD; slice 5..10 = MM-DD.
  return iso.slice(5, 10)
}

function isAbnormal(o: EncounterObservation): boolean {
  // Interpretation wins when present; the structured-range flag is only a
  // fallback for when the source shipped no interpretation (2026-07-08 policy).
  const label = o.interpretationLabel
  if (label) return isAbnormalInterpretationLabel(label)
  return !!o.refRangeAbnormal
}

/** Compute the one-line trend summary shown next to the analyte name. */
function buildTrendSummary(series: EncounterTestSeries): { primary: string; flag?: string } {
  const vals = series.values
  if (vals.length === 0) return { primary: '—' }
  if (vals.length === 1) return { primary: vals[0].value }

  const first = vals[0]
  const last = vals[vals.length - 1]
  // All identical → just one value (no arrow).
  const allSame = vals.every((v) => v.value === first.value)
  const primary = allSame ? first.value : `${first.value} → ${last.value}`

  // Abnormal flag wording. Tries to detect the common "all low" / "all high"
  // pattern with a simple value-vs-range check; falls back to a count.
  if (series.abnormalCount === 0) return { primary }
  if (series.abnormalCount === vals.length) {
    const directions = vals.map((v) => inferDirection(v.referenceText, v.value))
    if (directions.every((d) => d === 'low')) return { primary, flag: '全部偏低' }
    if (directions.every((d) => d === 'high')) return { primary, flag: '全部偏高' }
    return { primary, flag: '全部異常' }
  }
  return { primary, flag: `${series.abnormalCount} 筆異常` }
}

/** Parse a referenceText like "[3.9–10.6 1000/uL]" → low/high numbers, then
 *  decide whether the value sits below low / above high. Returns null when
 *  the range isn't a closed numeric interval. */
function inferDirection(
  referenceText: string | undefined,
  value: string,
): 'low' | 'high' | null {
  const result = value.match(/^(<=|>=|<|>|≤|≥)?\s*([-+]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?=\s|$)/)
  if (!referenceText || !result) return null
  const [, op, numeric] = result
  const num = Number(numeric)
  // Match "[lo–hi <unit>]" or "[lo-hi <unit>]" — note FHIR's en-dash habit.
  const m = referenceText.match(/\[\s*([-+]?\d+(?:\.\d+)?)\s*[–-]\s*([-+]?\d+(?:\.\d+)?)/)
  if (!m) return null
  const lo = parseFloat(m[1])
  const hi = parseFloat(m[2])
  if (![num, lo, hi].every(Number.isFinite) || lo > hi) return null
  // A bound establishes direction only if every possible result is outside the interval.
  if ((!op || op.startsWith('<') || op === '≤') && (num < lo || (op === '<' && num === lo))) return 'low'
  if ((!op || op.startsWith('>') || op === '≥') && (num > hi || (op === '>' && num === hi))) return 'high'
  return null
}

export function AnalyteTrendRow({ series, defaultExpanded = false }: AnalyteTrendRowProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const trend = buildTrendSummary(series)
  // Single-value series doesn't need a fold — render the row as a static
  // line so it sits alongside other analytes naturally.
  const isFoldable = series.values.length > 1
  const hasAnyAbnormal = series.abnormalCount > 0
  const hasUnassessedRange = series.values.some((v) => v.refRangeUnassessed)
  const toggleExpanded = () => {
    if (isFoldable) setExpanded((v) => !v)
  }

  return (
    <div
      className={cn(
        "rounded-lg border bg-muted/40",
        hasAnyAbnormal && "border-red-200 bg-red-50/30 dark:border-rose-500/25 dark:bg-rose-500/[0.06]",
      )}
    >
      <CompactLabResultRow
        title={series.title}
        value={trend.primary}
        abnormal={hasAnyAbnormal}
        referenceText={series.values[0]?.referenceText}
        rangeUnassessed={hasUnassessedRange}
        valueMaxWidthClassName="max-w-[12rem]"
        titleActions={isFoldable ? (
          <span className="inline-flex shrink-0 items-center rounded-full bg-muted/70 px-1.5 py-0 text-[0.625rem] tabular-nums text-muted-foreground">
            {series.values.length}
          </span>
        ) : undefined}
        afterValue={trend.flag ? (
          <span className="inline-flex shrink-0 items-center rounded-full border border-red-200 bg-red-50 px-1.5 py-0 text-[0.625rem] font-medium text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
            ⚠ {trend.flag}
          </span>
        ) : undefined}
        // The fold chevron is one glyph, so it shares the primary line instead
        // of taking the phone layout's full-width second row (that row exists
        // to keep a source/date cluster off the clinical name — a lone 12px
        // chevron there cost more height than the chevron).
        trailingInline
        trailingContent={isFoldable ? (
          <ChevronDown
            className={cn(
              "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200",
              expanded && "rotate-180",
            )}
            aria-hidden
          />
        ) : undefined}
        role={isFoldable ? "button" : undefined}
        tabIndex={isFoldable ? 0 : undefined}
        ariaExpanded={isFoldable ? expanded : undefined}
        onClick={isFoldable ? toggleExpanded : undefined}
        onKeyDown={isFoldable ? (event) => {
          if (!isFoldable) return
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault()
            toggleExpanded()
          }
        } : undefined}
        className={cn(
          "border-0 bg-transparent",
          isFoldable ? "cursor-pointer hover:bg-muted/60" : "cursor-default",
        )}
      />

      {/* Expanded: per-day values. Each row carries its own abnormal styling
          so the eye can still pick out the bad days inside the series. */}
      {expanded && (
        <div className="space-y-0 border-t border-border/60 px-1.5 py-1.5">
          {series.values.map((v) => {
            const abn = isAbnormal(v)
            return (
              <CompactLabResultRow
                key={v.id}
                title={shortDate(v.effectiveDateTime) || "—"}
                value={v.value}
                abnormal={abn}
                referenceText={v.referenceText}
                rangeUnassessed={v.refRangeUnassessed}
                titleColumnClassName="flex-none basis-[2.5rem] md:basis-[2.5rem]"
                titleClassName="font-mono text-[0.6875rem] font-normal tabular-nums text-muted-foreground"
                className="border-0 bg-background/70 px-2 py-1"
              />
            )
          })}
        </div>
      )}
    </div>
  )
}
