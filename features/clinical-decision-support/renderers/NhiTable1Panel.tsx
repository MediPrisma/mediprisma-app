"use client"

import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { Bug, Check, Copy, Database, FileSearch, LoaderCircle, Settings2 } from 'lucide-react'
import { AiExecutionDiagnosticsDialog } from '@/src/shared/components/AiExecutionDiagnosticsDialog'
import { downloadAiExecutionDiagnostics } from '@/src/shared/utils/ai-execution-diagnostics'
import { locales } from '@/src/shared/i18n/i18n.config'
import { DataSelectionDrawer } from '@/features/data-selection'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/src/shared/utils/cn.utils'
import { useAiExecutionDiagnosticsStore } from '@/src/application/stores/ai-execution-diagnostics.store'
import { ModelPicker } from '@/src/shared/components/ModelPicker'
import { useSecondTick } from '@/src/shared/hooks/use-second-tick.hook'
import type { ResourceNavTarget } from '@/src/application/stores/resource-navigation.store'
import { formatGenerationDuration } from '@/features/medical-summary/utils/summary-generation-info'
import { TherapyResponseChart } from './TherapyResponseChart'
import { useNhiChartNoteCopy } from './NhiChartNoteCopy'
import { useCopyToClipboard } from '@/src/shared/hooks/use-copy-to-clipboard'
import { carriedLabel, useCarriedLookup } from './visit/carried-answer-context'
import type { CdssCoverageCheck, CdssCoverageSummary, CdssFactSource } from '../types'
import {
  selectNhiLipidAiCriteria,
  type NhiLipidAiDecision,
  type NhiLipidAiSuggestion,
} from '../ai/nhi-lipid-ai-assist'
import {
  useNhiLipidAiAssist,
  type NhiLipidAiAssist,
} from '../hooks/use-nhi-lipid-ai-assist.hook'
import {
  useNhiLipidReviewProvenance,
  type NhiLipidAnswerProvenance,
  type NhiLipidAnswerProvenanceById,
} from '../stores/nhi-lipid-review.store'

/**
 * 表一 read in the order a clinician asks it: ① which tier, ② on what basis,
 * ③ the tier's goals against the latest lipids, ④ the chart note, ⑤ the drug
 * on record and the tier's prescribing ladder.
 *
 * The six tiers form a ladder: the supported tier filled, the tiers above it
 * hatched with 「?」 because an unresolved criterion is 「查不到」, never 「沒有」.
 * A tier read one row too low denies a covered statin, one row too high claims
 * coverage the record cannot support. Each step opens its own criteria.
 *
 * Every clinical string comes from the pack, including each clause's bracket.
 * This file decides where things sit on screen.
 */

/** The 表一 columns, left to right, as the published table orders them. */
const COLUMNS = ['none', 'low', 'moderate', 'high', 'very-high', 'extreme'] as const

const MARK: Record<CdssCoverageCheck['state'], { glyph: string; lit: boolean }> = {
  yes: { glyph: '✓', lit: true },
  no: { glyph: '✕', lit: false },
  unknown: { glyph: '?', lit: false },
}

/** 表一 prints a number; the pack formats it. Read it back for the bar height. */
function threshold(initiation: string): number {
  const digits = initiation.replace(/[^0-9]/g, '')
  return digits ? Number(digits) : 0
}

const ANSWER_LABEL: Record<CdssCoverageCheck['state'], [zh: string, en: string]> = {
  yes: ['符合', 'Met'],
  no: ['不符合', 'Not met'],
  unknown: ['未確認', 'Unconfirmed'],
}

type PrescribingStep = NonNullable<CdssCoverageSummary['tiers'][number]['prescribing']>[number]

/**
 * Pack evidence says "prescribed" even when dose, intensity or elapsed-time
 * details leave the whole Table 1 rung unresolved. Keep that useful medication
 * fact visually separate from the rung's clinical state.
 */
function hasCurrentMedication(step: PrescribingStep): boolean {
  const evidence = step.evidence?.trim() ?? ''
  return /^(處方中(?:：|。)|Prescribed(?:[:.]|$))|ezetimibe 處方中|Ezetimibe is prescribed/i.test(evidence)
}

type ProvenanceKind = 'record' | 'ai' | 'manual-modified' | 'manual-selected' | 'manual-reviewed'

const PROVENANCE_STYLE: Record<ProvenanceKind, string> = {
  'manual-reviewed': 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200',
  record: 'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-200',
  ai: 'border-violet-300 bg-violet-50 text-violet-800 dark:border-violet-500/40 dark:bg-violet-500/10 dark:text-violet-200',
  'manual-modified': 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200',
  'manual-selected': 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200',
}

function ProvenanceBadge({
  kind,
  isEnglish,
  testId,
}: {
  kind: ProvenanceKind
  isEnglish: boolean
  testId?: string
}) {
  const label: Record<ProvenanceKind, [zh: string, en: string]> = {
    'manual-reviewed': ['醫師已覆核', 'Clinician reviewed'],
    record: ['自動帶入', 'Record autofill'],
    ai: ['AI 判讀', 'AI assessment'],
    'manual-modified': ['醫師修改', 'Clinician changed'],
    'manual-selected': ['醫師選擇', 'Clinician selected'],
  }
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-medium leading-none',
        PROVENANCE_STYLE[kind],
      )}
      data-testid={testId}
    >
      <span aria-hidden="true">{kind === 'record' ? '●' : kind === 'ai' ? '✦' : kind === 'manual-modified' ? '↺' : '✓'}</span>
      {label[kind][isEnglish ? 1 : 0]}
    </span>
  )
}

/**
 * One 表一 criterion: a mark, the clause's label, and what the record says.
 *
 * The clause's bracket and the clinician's answer appear after an explicit
 * click or keyboard activation, so scanning across a dense table does not
 * repeatedly cover adjacent criteria with transient cards.
 * Twenty-six criteria each carrying three answer buttons is a screen that asks
 * everything and is read by nobody; the tier only moves on a few of them, and
 * those are the ones a clinician opens.
 */
function Criterion({
  check,
  isEnglish,
  onAnswer,
  aiSuggestion,
  aiDecision,
  answerProvenance,
  recordSources,
  onNavigate,
  inline,
}: {
  check: CdssCoverageCheck
  isEnglish: boolean
  /** One line, name first: `basis` names what placed the patient, `row` lists a tier's criteria. */
  inline?: 'basis' | 'row'
  onAnswer?: (
    id: string,
    state: CdssCoverageCheck['state'] | undefined,
    provenance?: NhiLipidAnswerProvenance,
  ) => void
  aiSuggestion?: NhiLipidAiSuggestion
  aiDecision?: NhiLipidAiDecision
  answerProvenance?: NhiLipidAnswerProvenance
  recordSources?: readonly CdssFactSource[]
  onNavigate?: (target: ResourceNavTarget) => void
}) {
  const [popoverOpen, setPopoverOpen] = useState(false)
  // A judgement brought in from a saved record says which record, as every carried answer does.
  const carried = useCarriedLookup()(`lipid:${check.id}`)
  const mark = MARK[check.state]
  const fromCode = check.state === 'yes' && check.origin === 'record'
  const aiApplied = answerProvenance?.source === 'ai'
  const manuallyChanged = answerProvenance?.source === 'manual'
  const provenanceKind: ProvenanceKind | undefined = aiApplied
    ? 'ai'
    : manuallyChanged
      ? answerProvenance?.manualAction === 'reviewed' ? 'manual-reviewed' : answerProvenance?.manualAction === 'selected' ? 'manual-selected' : 'manual-modified'
      : check.origin === 'record' && check.state !== 'unknown'
        ? 'record'
        : undefined
  const glyph = fromCode && !answerProvenance && check.evidenceKind !== 'measurement' ? '◐' : mark.glyph
  const states: readonly CdssCoverageCheck['state'][] = ['yes', 'no', 'unknown']
  const recordState = answerProvenance?.recordState
    ?? (check.origin === 'record' ? check.state : undefined)
  const overridesAi = answerProvenance?.source === 'ai' || answerProvenance?.overrides === 'ai'
  const reviewedAi = manuallyChanged
    && answerProvenance?.manualAction === 'reviewed'
    && answerProvenance?.overrides === 'ai'
  const retainsAiEvidence = aiApplied || reviewedAi
  const traceableRecordSources = check.origin === 'record' ? recordSources ?? [] : []
  const interactive = Boolean(onAnswer && check.editable)
    || Boolean(check.detail)
    || Boolean(retainsAiEvidence && aiSuggestion)
    || traceableRecordSources.length > 0
  const aiEvidenceCount = aiSuggestion?.evidence.length ?? 0
  const aiDisplayValue = retainsAiEvidence && aiSuggestion && aiSuggestion.state !== 'unknown'
    ? aiSuggestion.rationale || check.value
    : check.value
  const answerManually = (state: CdssCoverageCheck['state']) => {
    if (!onAnswer) return
    const confirmsRecordCode = !answerProvenance
      && check.origin === 'record'
      && check.evidenceKind === 'code'
      && check.state === 'yes'
      && state === check.state
    // Re-clicking an already reviewed answer is a no-op. The exception is a
    // record-code positive: clicking its preselected 「符合」 is the explicit
    // clinical confirmation the ◐ marker says is still missing.
    if (state === check.state && !confirmsRecordCode) return
    // Selecting the record's original value is a restore, not another manual
    // assertion. An AI override is the exception: choosing the record value is
    // still a clinician correction of that AI assessment and remains visible.
    // Confirming a record code is also not a restore: its value stays yes while
    // its evidence layer changes from claim support to explicit review.
    if (recordState !== undefined && state === recordState && !overridesAi && !confirmsRecordCode) {
      onAnswer(check.id, undefined)
      return
    }
    const manualAction = confirmsRecordCode || (!overridesAi && recordState === 'unknown')
      ? 'selected'
      : 'modified'
    onAnswer(check.id, state, {
      source: 'manual',
      manualAction,
      ...(recordState !== undefined ? { recordState } : {}),
      overrides: overridesAi ? 'ai' : 'record',
    })
  }

  const body = (
    <>
      <span
        aria-hidden="true"
        className={cn('w-3 shrink-0 font-semibold', mark.lit ? 'text-primary' : 'text-muted-foreground/70')}
      >
        {glyph}
      </span>
      <span className="min-w-0 flex-1 space-y-0.5 text-left">
        <span
          className={cn(
            inline ? 'inline' : 'block',
            inline === 'basis' ? 'text-[15px] font-semibold text-foreground'
              : mark.lit ? 'font-medium text-foreground' : 'text-muted-foreground',
            (check.detail || (retainsAiEvidence && aiSuggestion) || traceableRecordSources.length > 0)
              && 'underline decoration-dotted decoration-muted-foreground/50 underline-offset-4',
          )}
        >
          {check.label}
        </span>
        <span className={cn('text-xs tabular-nums', inline ? 'ml-2 inline text-muted-foreground' : 'block', !inline && (mark.lit ? 'text-primary' : 'text-muted-foreground'))}>
          {/* The basis lists met rows only; elsewhere the effective answer can differ from the record's text. */}
          {inline === 'basis' ? null : (
            <span className="font-medium text-foreground">
              {isEnglish ? ANSWER_LABEL[check.state][1] : ANSWER_LABEL[check.state][0]}
            </span>
          )}
          {aiDisplayValue ? `${inline === 'basis' ? '' : ' · '}${aiDisplayValue}` : ''}
          {provenanceKind ? (
            <span className="ml-1 inline-block">
              <ProvenanceBadge
                kind={provenanceKind}
                isEnglish={isEnglish}
                testId={`nhi-criterion-provenance-${check.id}`}
              />
            </span>
          ) : null}
          {carried ? (
            <span className="ml-1 inline-flex items-center rounded border border-primary/25 bg-primary/5 px-1 text-[11px] tabular-nums text-primary"
              data-carried-from={carried} data-testid={`nhi-criterion-carried-${check.id}`}>
              {carriedLabel(carried, isEnglish)}
            </span>
          ) : null}
        </span>
        {aiSuggestion && aiSuggestion.state !== 'unknown' && aiEvidenceCount > 0 && (manuallyChanged || aiApplied || !aiDecision) ? (
          <span className="mt-1 flex items-center gap-1 text-xs font-medium text-primary">
            <FileSearch className="h-3 w-3" aria-hidden="true" />
            {answerProvenance?.manualAction === 'reviewed'
              ? isEnglish ? 'Clinician reviewed this assessment' : '醫師已覆核此判讀'
              : manuallyChanged
              ? isEnglish
                ? `Clinician changed this to ${ANSWER_LABEL[check.state][1].toLowerCase()}`
                : `醫師已改為${ANSWER_LABEL[check.state][0]}`
              : isEnglish
                ? `AI assessed ${aiSuggestion.state === 'yes' ? 'met' : 'not met'} · included in tier`
                : `AI 判讀${aiSuggestion.state === 'yes' ? '符合' : '不符合'} · 已納入分級`}
            {!manuallyChanged || reviewedAi
              ? aiEvidenceCount > 0
                ? isEnglish
                  ? ` · ${aiEvidenceCount} source${aiEvidenceCount === 1 ? '' : 's'} · click to review`
                  : ` · ${aiEvidenceCount} 筆來源 · 點擊查看`
                : isEnglish ? ' · no traceable source' : ' · 缺少可回查來源'
              : null}
          </span>
        ) : null}
        {traceableRecordSources.length > 0 ? (
          <span className="mt-1 flex items-center gap-1 text-xs font-medium text-primary">
            <Database className="h-3 w-3" aria-hidden="true" />
            {isEnglish
              ? `Record evidence · ${traceableRecordSources.length} source${traceableRecordSources.length === 1 ? '' : 's'} · click to review`
              : `自動帶入依據 · ${traceableRecordSources.length} 筆來源 · 點擊查看`}
          </span>
        ) : null}
      </span>
    </>
  )

  if (!interactive) {
    return <div className="flex gap-2 py-1.5 text-[13px] leading-relaxed">{body}</div>
  }

  return (
    <Popover
      open={popoverOpen}
      onOpenChange={setPopoverOpen}
    >
      <PopoverTrigger
        className="flex w-full gap-2 rounded-sm py-1.5 text-[13px] leading-relaxed hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={check.label}
        onClick={(event) => {
          if (window.getSelection()?.toString()) event.preventDefault()
        }}
      >
        {body}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-72 space-y-3 text-xs leading-relaxed"
        data-testid={`nhi-criterion-popover-${check.id}`}
      >
        <div className="space-y-1">
          <p className="text-sm font-medium">{check.label}</p>
          {check.detail ? <p className="text-muted-foreground">{check.detail}</p> : null}
          <p className="tabular-nums text-muted-foreground">{aiDisplayValue}</p>
        </div>
        {aiSuggestion && (aiApplied || manuallyChanged) ? (
          <div className="space-y-2 border-t border-border pt-2">
            <p className="font-medium">
              {isEnglish ? 'AI evidence' : 'AI 判讀依據'}
              {aiEvidenceCount > 0 ? ` · ${aiEvidenceCount}` : ''}
            </p>
            {aiSuggestion.rationale ? <p className="text-muted-foreground">{aiSuggestion.rationale}</p> : null}
            {aiSuggestion.evidence.map((evidence) => (
              <blockquote key={`${evidence.sourceKey}-${evidence.excerpt}`} className="space-y-1 border-l-2 border-primary/40 pl-2">
                <p>「{evidence.excerpt}」</p>
                {onNavigate ? (
                  <button
                    type="button"
                    className="min-h-8 text-left text-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => onNavigate({
                      resourceType: evidence.sourceResourceType,
                      resourceId: evidence.sourceResourceId,
                      display: evidence.sourceLabel,
                      date: evidence.date,
                      evidenceQuote: evidence.excerpt,
                    })}
                  >
                    {isEnglish ? 'Open source record' : '開啟原始病歷'} · {evidence.sourceLabel}{evidence.date ? ` · ${evidence.date}` : ''}
                  </button>
                ) : (
                  <footer className="text-muted-foreground">{evidence.sourceLabel}{evidence.date ? ` · ${evidence.date}` : ''}</footer>
                )}
              </blockquote>
            ))}
            {aiEvidenceCount === 0 ? (
              <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                {isEnglish
                  ? 'No source passage can be traced in the selected record. This result must not affect the tier; run the AI review again.'
                  : '在目前選定病歷中沒有可回查的原文；此結果不應影響分級，請重新執行 AI 判讀。'}
              </p>
            ) : null}
            {aiSuggestion.missing.length > 0 ? (
              <p className="text-muted-foreground">
                {isEnglish ? 'Still needed: ' : '仍需補充：'}{aiSuggestion.missing.join(isEnglish ? '; ' : '；')}
              </p>
            ) : null}
          </div>
        ) : null}
        {traceableRecordSources.length > 0 ? (
          <div className="space-y-2 border-t border-border pt-2">
            <p className="font-medium">
              {isEnglish ? 'Record evidence' : '自動帶入依據'} · {traceableRecordSources.length}
            </p>
            {traceableRecordSources.map((source) => {
              const codingLabel = source.coding?.map((coding) => coding.display || coding.code).filter(Boolean).join('、')
              const sourceLabel = codingLabel || (typeof source.value === 'string' ? source.value : undefined) || check.label
              const sourceMeta = [source.resourceType, source.date, source.facility].filter(Boolean).join(' · ')
              return onNavigate ? (
                <button
                  key={`${source.resourceType}-${source.resourceId}`}
                  type="button"
                  className="block min-h-8 w-full rounded-sm border-l-2 border-primary/40 pl-2 text-left text-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => onNavigate({
                    resourceType: source.resourceType,
                    resourceId: source.resourceId,
                    display: sourceLabel,
                    date: source.date,
                  })}
                >
                  {isEnglish ? 'Open source record' : '開啟原始病歷'} · {sourceLabel}
                  {sourceMeta ? <span className="block text-muted-foreground no-underline">{sourceMeta}</span> : null}
                </button>
              ) : (
                <div key={`${source.resourceType}-${source.resourceId}`} className="border-l-2 border-primary/40 pl-2">
                  <p>{sourceLabel}</p>
                  {sourceMeta ? <p className="text-muted-foreground">{sourceMeta}</p> : null}
                </div>
              )
            })}
          </div>
        ) : null}
        {onAnswer && check.editable ? (
          <div className="space-y-2 border-t border-border pt-2">
            <p className="text-muted-foreground">
              {isEnglish
                ? 'A change recalculates the tier immediately and overrides the AI assessment for this visit.'
                : '修改後立即重新計算分級，並覆蓋本次看診的 AI 判讀。'}
            </p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={check.label}>
              {states.map((state) => (
                <button
                  key={state}
                  type="button"
                  aria-pressed={check.state === state}
                  onClick={() => answerManually(state)}
                  className={cn(
                    'min-h-11 flex-1 rounded-md border px-2.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    check.state === state
                      ? 'border-primary bg-primary/10 font-medium text-primary'
                      : 'border-border hover:bg-muted/40',
                  )}
                >
                  {isEnglish ? ANSWER_LABEL[state][1] : ANSWER_LABEL[state][0]}
                </button>
              ))}
            </div>
            {check.origin === 'physician' ? (
              <button
                type="button"
                className="underline underline-offset-2 hover:text-foreground"
                onClick={() => onAnswer(check.id, undefined)}
              >
                {isEnglish ? 'Restore the record reading' : '恢復資料判讀'}
              </button>
            ) : null}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

const AI_STATE_LABEL: Record<NhiLipidAiSuggestion['state'], [zh: string, en: string]> = {
  yes: ['判讀符合', 'Assessed met'],
  no: ['判讀不符合', 'Assessed not met'],
  unknown: ['仍無法判斷', 'Still unknown'],
}

const AI_CONFIDENCE_LABEL: Record<NhiLipidAiSuggestion['confidence'], [zh: string, en: string]> = {
  high: ['高信心', 'High confidence'],
  medium: ['中信心', 'Medium confidence'],
  low: ['低信心', 'Low confidence'],
}

function AiSuggestionCard({
  suggestion,
  check,
  isEnglish,
  answerProvenance,
  onAnswer,
  onNavigate,
}: {
  suggestion: NhiLipidAiSuggestion
  check?: CdssCoverageCheck
  isEnglish: boolean
  answerProvenance?: NhiLipidAnswerProvenance
  onAnswer?: NhiTable1PanelProps['onAnswer']
  onNavigate?: (target: ResourceNavTarget) => void
}) {
  const clinicianChanged = answerProvenance?.source === 'manual'
  const included = suggestion.state !== 'unknown'
    && answerProvenance?.source === 'ai'
    && check?.state === suggestion.state
  return (
    <article
      className="space-y-1 border-b border-border py-2 last:border-b-0"
      data-testid={`nhi-lipid-ai-suggestion-${suggestion.criterionId}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-sm font-semibold">{check?.label ?? suggestion.criterionId}</p>
        <Badge className="bg-primary/10 text-primary hover:bg-primary/10">
          {AI_STATE_LABEL[suggestion.state][isEnglish ? 1 : 0]}
        </Badge>
        <span className="text-[11px] text-muted-foreground">
          {AI_CONFIDENCE_LABEL[suggestion.confidence][isEnglish ? 1 : 0]}
        </span>
      </div>
      <details className="text-xs">
        <summary className="min-h-9 cursor-pointer py-2 text-primary">{isEnglish ? 'Evidence' : '判讀依據'}</summary>
      {suggestion.rationale ? (
        <p className="text-xs leading-relaxed text-muted-foreground">{suggestion.rationale}</p>
      ) : null}
      {suggestion.evidence.map((evidence) => (
        <blockquote
          key={`${evidence.sourceKey}-${evidence.excerpt}`}
          className="space-y-1 border-l-2 border-primary/40 pl-3 text-xs leading-relaxed"
        >
          <p>「{evidence.excerpt}」</p>
          <footer className="text-[11px] text-muted-foreground">
            {onNavigate ? (
              <button
                type="button"
                className="min-h-6 text-left text-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onNavigate({
                  resourceType: evidence.sourceResourceType,
                  resourceId: evidence.sourceResourceId,
                  display: evidence.sourceLabel,
                  date: evidence.date,
                  evidenceQuote: evidence.excerpt,
                })}
              >
                {isEnglish ? 'Open source record' : '開啟原始病歷'} · {evidence.sourceLabel}{evidence.date ? ` · ${evidence.date}` : ''}
              </button>
            ) : (
              <>{evidence.sourceLabel}{evidence.date ? ` · ${evidence.date}` : ''}</>
            )}
          </footer>
        </blockquote>
      ))}
      </details>
      {answerProvenance?.manualAction === 'reviewed' ? (
        <p className="text-xs font-medium text-primary">{isEnglish ? 'Clinician reviewed this assessment.' : '醫師已覆核此判讀。'}</p>
      ) : clinicianChanged ? (
        <p className="text-xs font-medium text-amber-800 dark:text-amber-200">
          {isEnglish
            ? `Clinician changed this to ${check ? ANSWER_LABEL[check.state][1].toLowerCase() : 'another answer'}.`
            : `醫師已改為${check ? ANSWER_LABEL[check.state][0] : '其他答案'}。`}
        </p>
      ) : included ? (
        <p className="flex items-center gap-1.5 text-xs font-medium text-primary">
          <Check className="h-4 w-4" aria-hidden="true" />
          {isEnglish ? 'Applied to the current assessment.' : '已套用至目前評估。'}
        </p>
      ) : null}
      {onAnswer && check?.editable ? (
        <details>
          <summary className="min-h-9 cursor-pointer py-2 text-xs text-primary">{isEnglish ? 'Change' : '修改'}</summary>
        <div className="flex flex-wrap gap-1.5 pt-2" role="group" aria-label={isEnglish ? `Review ${check.label}` : `覆核${check.label}`}>
          {(['yes', 'no', 'unknown'] as const).map((state) => (
            <button
              key={state}
              type="button"
              aria-pressed={check.state === state}
              className={cn(
                'min-h-11 flex-1 rounded-md border px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                check.state === state ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border hover:bg-muted/40',
              )}
              onClick={() => onAnswer(check.id, state, {
                ...answerProvenance,
                source: 'manual',
                reviewedAt: state === check.state ? new Date().toISOString() : undefined,
                manualAction: state === check.state ? 'reviewed' : 'modified',
                recordState: answerProvenance?.recordState,
                overrides: 'ai',
              })}
            >
              {isEnglish ? ANSWER_LABEL[state][1] : ANSWER_LABEL[state][0]}
            </button>
          ))}
        </div>
        </details>
      ) : null}
    </article>
  )
}

function NhiLipidAiReview({
  ai,
  checks,
  reviewableCount,
  patientId,
  isEnglish,
  onAnswer,
  answerProvenance,
  onNavigate,
}: {
  ai: NhiLipidAiAssist
  checks: readonly CdssCoverageCheck[]
  reviewableCount: number
  patientId?: string
  isEnglish: boolean
  onAnswer?: (
    id: string,
    state: CdssCoverageCheck['state'] | undefined,
    provenance?: NhiLipidAnswerProvenance,
  ) => void
  answerProvenance?: NhiLipidAnswerProvenanceById
  onNavigate?: (target: ResourceNavTarget) => void
}) {
  const diagnostic = useAiExecutionDiagnosticsStore(state => state.records.filter(record => record.feature === 'nhi-lipid-ai-assist' && record.operationKey === `nhi-lipid-ai:${patientId ?? 'none'}`).at(-1))
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false)
  const [dataScopeOpen, setDataScopeOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const suggestions = ai.suggestions
  const decisions = ai.decisions
  const decide = ai.decide
  const checkById = useMemo(
    () => new Map(checks.map((check) => [check.id, check])),
    [checks],
  )
  const allSuggestions = Object.values(suggestions)
  const decisive = allSuggestions.filter((suggestion) => suggestion.state !== 'unknown')
    .sort((a, b) => Number(checkById.get(b.criterionId)?.state !== b.state)
      - Number(checkById.get(a.criterionId)?.state !== a.state))
  const unknown = allSuggestions.filter((suggestion) => (checkById.get(suggestion.criterionId)?.state ?? 'unknown') === 'unknown')
  const included = allSuggestions.filter(suggestion => checkById.get(suggestion.criterionId)?.state === 'yes')
  const notMet = allSuggestions.filter(suggestion => checkById.get(suggestion.criterionId)?.state === 'no')
  const unresolved = allSuggestions.length - included.length - notMet.length
  const clinicianChanged = allSuggestions.filter((suggestion) => (
    answerProvenance?.[suggestion.criterionId]?.source === 'manual'
    && answerProvenance?.[suggestion.criterionId]?.manualAction !== 'reviewed'
  ))
  const disabled = !patientId || !onAnswer || !ai.isDataReady || ai.isRunning || reviewableCount === 0
  const tick = useSecondTick(ai.isRunning)
  const runningStartedAt = ai.latestAttempt ? Date.parse(ai.latestAttempt.startedAt) : Number.NaN
  const runningDuration = ai.isRunning && Number.isFinite(runningStartedAt)
    ? formatGenerationDuration(Math.max(0, tick - runningStartedAt)) ?? '00:00'
    : undefined
  const completedStartedAt = ai.lastCompleted ? Date.parse(ai.lastCompleted.startedAt) : Number.NaN
  const completedAt = ai.lastCompleted?.completedAt ? Date.parse(ai.lastCompleted.completedAt) : Number.NaN
  const completedDuration = Number.isFinite(completedStartedAt) && Number.isFinite(completedAt)
    ? formatGenerationDuration(Math.max(0, completedAt - completedStartedAt))
    : undefined

  useEffect(() => {
    if (!onAnswer) return
    for (const suggestion of Object.values(suggestions)) {
      const provenance = answerProvenance?.[suggestion.criterionId]
      if (provenance?.source === 'manual' || decisions[suggestion.criterionId]) continue
      if (suggestion.state === 'unknown' || suggestion.evidence.length === 0) {
        if (provenance?.source === 'ai') onAnswer(suggestion.criterionId, undefined)
        continue
      }
      onAnswer(suggestion.criterionId, suggestion.state, {
        source: 'ai',
        recordState: checkById.get(suggestion.criterionId)?.state,
        modelId: suggestion.modelId,
        modelName: suggestion.modelName,
        generatedAt: suggestion.generatedAt,
        confidence: suggestion.confidence,
      })
      decide(suggestion.criterionId, 'applied')
    }
  }, [answerProvenance, checkById, decide, decisions, onAnswer, suggestions])

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card" data-testid="nhi-lipid-ai-review">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
        <div className="mr-auto min-w-fit">
          <p className="flex items-center gap-1.5 text-sm font-semibold leading-none">
            <FileSearch className="h-4 w-4 text-primary" aria-hidden="true" />
            {isEnglish ? 'AI-assisted evidence review' : 'AI 協助判讀'}
          </p>
        </div>
        <div className="flex min-w-0 flex-1 flex-nowrap items-center justify-end gap-1.5 @max-[24rem]:basis-full">
          {ai.selectedModelId && ai.fallbackModelId && ai.selectModel ? (
            <ModelPicker
              modelId={ai.selectedModelId}
              fallbackModelId={ai.fallbackModelId}
              onSelect={ai.selectModel}
              disabled={ai.isRunning}
              compact
              tooltip={isEnglish ? 'Model for this AI evidence review' : '本次 AI 證據判讀使用的模型'}
              triggerClassName="min-h-11 min-w-0 flex-1 basis-24 text-xs shadow-none sm:max-w-[12rem] lg:min-h-8"
            />
          ) : null}
          <Button
            type="button"
            size="sm"
            variant={allSuggestions.length > 0 ? 'outline' : 'default'}
            disabled={disabled}
            className="min-h-11 shrink-0 gap-1.5 px-3 text-xs shadow-none hover:shadow-none lg:min-h-8"
            data-testid="nhi-lipid-ai-run"
            onClick={() => { void ai.run() }}
          >
            {ai.isRunning
              ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              : <FileSearch className="h-4 w-4" aria-hidden="true" />}
            {ai.isRunning
              ? isEnglish ? 'Reviewing…' : 'AI 判讀中…'
              : allSuggestions.length > 0
                ? isEnglish ? 'Review again' : '重新判讀'
                : isEnglish ? 'Start' : '開始'}
          </Button>
          <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant={settingsOpen || dataScopeOpen ? 'secondary' : 'outline'}
                disabled={ai.isRunning}
                className="min-h-11 shrink-0 gap-1 px-2 text-xs shadow-none hover:shadow-none lg:min-h-8"
                aria-label={isEnglish ? 'AI review settings' : 'AI 判讀設定'}
              >
                <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-64 space-y-1 p-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="min-h-11 w-full justify-start gap-2 px-2 text-xs lg:min-h-8"
                onClick={() => {
                  setSettingsOpen(false)
                  setDataScopeOpen(true)
                }}
                disabled={!patientId}
              >
                <Database className="h-3.5 w-3.5" aria-hidden="true" />
                {isEnglish ? 'Data scope' : '資料範圍'}
              </Button>
              <div className="flex justify-end border-t pt-1">
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  disabled={!diagnostic}
                  aria-label={isEnglish ? 'View AI execution details' : '查看 AI 執行紀錄'}
                  title={diagnostic
                    ? isEnglish ? 'View AI execution details' : '查看 AI 執行紀錄'
                    : isEnglish ? 'Run an AI review to view execution details' : '完成一次 AI 判讀後可查看執行紀錄'}
                  onClick={() => {
                    setSettingsOpen(false)
                    setDiagnosticsOpen(true)
                  }}
                  className="h-8 w-8 text-muted-foreground"
                >
                  <Bug className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      <div className="space-y-2 border-t border-border px-4 py-2.5 empty:hidden">
      {ai.isRunning && runningDuration ? (
        <p
          className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground"
          data-testid="nhi-lipid-ai-run-meta"
          role="timer"
          aria-live="off"
        >
          <span className="font-medium text-primary">{isEnglish ? 'Reviewing' : '判讀中'}</span>
          <span aria-hidden="true">·</span>
          <span className="min-w-0 max-w-48 truncate" title={ai.latestAttempt?.modelName ?? ai.modelName}>
            {ai.latestAttempt?.modelName ?? ai.modelName}
          </span>
          <span aria-hidden="true">·</span>
          <span className="shrink-0 tabular-nums">
            {isEnglish ? `Elapsed ${runningDuration}` : `已等待 ${runningDuration}`}
          </span>
        </p>
      ) : !ai.isRunning && ai.lastCompleted && completedDuration ? (
        <p
          className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground"
          data-testid="nhi-lipid-ai-run-meta"
        >
          <span className="min-w-0 max-w-48 truncate" title={ai.lastCompleted.modelName ?? ai.modelName}>
            {ai.lastCompleted.modelName ?? ai.modelName}
          </span>
          <span aria-hidden="true">·</span>
          <span className="shrink-0 tabular-nums">
            {isEnglish ? `Duration ${completedDuration}` : `耗時 ${completedDuration}`}
          </span>
        </p>
      ) : null}

      {!ai.isDataReady && patientId ? (
        <p className="text-xs text-muted-foreground" role="status">
          {isEnglish ? 'Preparing the selected clinical data…' : '正在準備目前選定的病歷資料…'}
        </p>
      ) : null}
      {ai.isRunning ? (
        <div className="space-y-1 text-xs text-muted-foreground" role="status" aria-live="polite">
          <p className="flex items-center gap-2">
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
            {isEnglish ? 'Waiting for the model’s complete assessment…' : '已開始請求，等待模型回傳完整判讀…'}
          </p>
          {ai.latestAttempt?.inputSummary ? (
            <>
              <p>{isEnglish
                ? `Prepared ${ai.latestAttempt.inputSummary.criteriaCount} criteria and ${ai.latestAttempt.inputSummary.sourceCount} source records.`
                : `已整理 ${ai.latestAttempt.inputSummary.criteriaCount} 項表一條件、${ai.latestAttempt.inputSummary.sourceCount} 筆來源。`}</p>
              <p>{Object.entries(ai.latestAttempt.inputSummary.sourceCounts).map(([type, count]) => {
                const names: Record<string, string> = { Encounter: '就醫', MedicationRequest: '用藥', MedicationStatement: '用藥陳述', Observation: '檢驗／量測', DiagnosticReport: '檢查報告', DocumentReference: '病歷文件', Composition: '病歷文件', Condition: '診斷', Procedure: '處置', CarePlan: '照護計畫', Immunization: '疫苗' }
                return `${isEnglish ? type : names[type] ?? type} ${count}`
              }).join(' · ')}</p>
              {ai.latestAttempt.inputSummary.earliestDate ? <p>{isEnglish ? 'Source dates: ' : '來源日期：'}{ai.latestAttempt.inputSummary.earliestDate} ～ {ai.latestAttempt.inputSummary.latestDate}</p> : null}
            </>
          ) : null}
          <p>{isEnglish
            ? 'Next: verify source quotations, then apply supported answers. This request does not report per-criterion progress.'
            : '回覆後將核對原文引用，再帶入有證據的答案。目前模型不回報逐項進度。'}</p>
        </div>
      ) : null}
      {ai.error ? (
        <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive" role="alert">
          {ai.error}
        </p>
      ) : null}

      {ai.error && ai.lastCompleted ? (
        <p className="text-[11px] text-muted-foreground">
          {isEnglish
            ? `Showing the last completed review from ${ai.lastCompleted.completedAt ?? ai.lastCompleted.startedAt}; it was not replaced by the failed attempt.`
            : `目前保留 ${ai.lastCompleted.completedAt ?? ai.lastCompleted.startedAt} 完成的上次判讀；失敗的本次嘗試未覆蓋它。`}
        </p>
      ) : null}

      <DataSelectionDrawer
        open={dataScopeOpen}
        onOpenChange={setDataScopeOpen}
        title={isEnglish ? 'AI review data scope' : 'AI 判讀資料範圍'}
        description={isEnglish ? 'Choose the clinical data included in this Table 1 AI review. This scope is independent from AI Summary.' : '選擇表一 AI 判讀要納入的病歷資料；此範圍獨立於 AI 摘要。'}
        applyHint={isEnglish ? 'Changes apply to the next review.' : '變更會套用至下一次判讀。'}
        modelId={ai.selectedModelId ?? ai.modelId}
        fallbackModelId={ai.fallbackModelId}
        consumer="nhiLipid"
      />
      <AiExecutionDiagnosticsDialog open={diagnosticsOpen} onOpenChange={setDiagnosticsOpen} records={diagnostic ? [diagnostic] : []} labels={locales[isEnglish ? 'en' : 'zh-TW'].aiDiagnostics} onDownloadAll={() => { if (diagnostic) downloadAiExecutionDiagnostics('nhi-lipid-ai-assist', [diagnostic]) }} onDownloadRecord={() => { if (diagnostic) downloadAiExecutionDiagnostics('nhi-lipid-ai-assist', [diagnostic]) }} />

      {allSuggestions.length > 0 ? (
        <div className="space-y-3" aria-live="polite">
          <p className="text-xs font-medium">
            {isEnglish
              ? `${included.length} met · ${notMet.length} not met · ${unresolved} unknown · ${clinicianChanged.length} changed by the clinician.`
              : `${included.length} 項符合 · ${notMet.length} 項不符合 · ${unresolved} 項未確認 · ${clinicianChanged.length} 項醫師修改。`}
          </p>
          <details>
            <summary className="min-h-11 cursor-pointer py-3 text-xs font-medium text-primary">{isEnglish ? 'Review findings and evidence' : '查看判讀結果與依據'}</summary>
          <div className="divide-y divide-border">
            {decisive.map((suggestion) => (
              <AiSuggestionCard
                key={suggestion.criterionId}
                suggestion={suggestion}
                check={checkById.get(suggestion.criterionId)}
                isEnglish={isEnglish}
                answerProvenance={answerProvenance?.[suggestion.criterionId]}
                onAnswer={onAnswer}
                onNavigate={onNavigate}
              />
            ))}
          </div>
          </details>
          {unknown.length > 0 ? (
            <details className="border-t border-border">
              <summary className="min-h-11 cursor-pointer py-3 text-xs font-medium text-primary">
                {isEnglish ? `Why ${unknown.length} items remain unknown` : `查看 ${unknown.length} 項仍待補資料原因`}
              </summary>
              <div className="space-y-2 border-t border-border py-3">
                {unknown.map((suggestion) => (
                  <div key={suggestion.criterionId} className="text-xs leading-relaxed">
                    <p className="font-medium">{checkById.get(suggestion.criterionId)?.label ?? suggestion.criterionId}</p>
                    <p className="text-muted-foreground">
                      {suggestion.rationale}
                      {suggestion.missing.length > 0 ? ` ${suggestion.missing.join('；')}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            </details>
          ) : null}

        </div>
      ) : null}
      </div>
    </div>
  )
}

export interface NhiTable1PanelProps {
  summary: CdssCoverageSummary
  locale: string
  patientId?: string
  onAnswer?: (
    id: string,
    state: CdssCoverageCheck['state'] | undefined,
    provenance?: NhiLipidAnswerProvenance,
  ) => void
  answerProvenance?: NhiLipidAnswerProvenanceById
  recordSources?: Readonly<Record<string, readonly CdssFactSource[]>>
  onNavigate?: (target: ResourceNavTarget) => void
  /** Development/review injection. Production omits this and uses the
   * patient-scoped connected wrapper below. */
  aiAssist?: NhiLipidAiAssist
}

type Tier = CdssCoverageSummary['tiers'][number]

const HIGH_TIERS: readonly string[] = ['high', 'very-high', 'extreme']
const DAY_MS = 24 * 60 * 60 * 1000
const TAIPEI_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' })

/** Compound 表一 rows, named in the basis by the met rows they are built from. */
const OPERANDS: Readonly<Record<string, readonly string[]>> = {
  'acs-diabetes': ['acs', 'diabetes'],
  'cad-pad-or-carotid': ['pad', 'carotid'],
  'pad-cad': ['cad'],
}

/** 表一 prints a goal as 「<100 / <130」; split it back into its two lipids. */
function goals(tier: Tier | undefined): { ldl?: string; nonHdl?: string } {
  if (!tier) return {}
  const [ldl, nonHdl] = tier.target.split(' / ')
  return { ldl: ldl || undefined, nonHdl: nonHdl && nonHdl !== '—' ? nonHdl : undefined }
}

/** Calendar days in the clinic's time zone, so yesterday's sample reads 1 day before 08:00 too. */
function daysSince(date: string | undefined, now = Date.now()): number | undefined {
  const sampled = date ? Date.parse(date.slice(0, 10)) : Number.NaN
  const today = Date.parse(TAIPEI_DATE.format(now))
  return Number.isFinite(sampled) ? Math.max(0, Math.round((today - sampled) / DAY_MS)) : undefined
}

/**
 * One lipid against the tier's goal: the goal, the latest value with its date
 * and age, and whether it meets the goal. The comparison is the plain number
 * against the pack's goal, never a clinical judgement of its own.
 */
function GoalRow({
  label, goal, reading, missing, isEnglish,
}: {
  label: string
  goal?: string
  reading?: { value: number; date?: string }
  /** Why there is no value; omitted while the package does not yet send the values at all. */
  missing?: string
  isEnglish: boolean
}) {
  const limit = goal ? threshold(goal) : undefined
  const gap = reading && limit !== undefined ? reading.value - limit : undefined
  const age = daysSince(reading?.date)
  const above = gap !== undefined && gap >= 0
  return (
    <div className="min-w-0" data-testid={`nhi-goal-${label}`}>
      <p className="text-xs text-muted-foreground tabular-nums">
        {label} {goal ? `${isEnglish ? 'goal' : '目標'} ${goal}` : isEnglish ? '· goal after tiering' : '· 分級確定後設定'}
      </p>
      <p className="flex items-baseline gap-1.5">
        <span className={cn(
          'text-[26px] font-bold leading-tight tabular-nums',
          !reading ? 'text-muted-foreground/60' : above ? 'text-amber-800 dark:text-amber-300' : gap !== undefined ? 'text-emerald-800 dark:text-emerald-300' : '',
        )}>
          {reading ? reading.value : '—'}
        </span>
        {reading ? <span className="text-xs text-muted-foreground">mg/dL</span> : null}
      </p>
      {reading ? (
        <p className="mt-0.5 flex flex-wrap gap-1.5 text-xs tabular-nums">
          {gap !== undefined ? (
            <span className={cn(
              'rounded px-1.5 py-0.5 font-semibold',
              above
                ? 'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200'
                : 'bg-emerald-50 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200',
            )}>
              {above ? `${isEnglish ? 'Above goal' : '未達標'} +${gap}` : isEnglish ? 'At goal' : '已達標'}
            </span>
          ) : null}
          <span className={cn(
            'rounded px-1.5 py-0.5',
            age !== undefined && age > 365 ? 'bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200' : 'text-muted-foreground',
          )}>
            {reading.date ?? (isEnglish ? 'date unknown' : '日期不明')}
            {age !== undefined ? ` · ${isEnglish ? `${age} days ago` : `${age} 天前`}` : ''}
          </span>
        </p>
      ) : missing ? (
        <p className="mt-0.5 text-xs text-muted-foreground">{missing}</p>
      ) : null}
    </div>
  )
}

const CARD = 'rounded-xl border border-border bg-card px-4 py-3.5'

function SectionTitle({ index, children, action }: { index: number; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex min-h-7 items-center gap-2">
      <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
        {index}
      </span>
      <h3 className="min-w-0 flex-1 text-[13px] font-medium text-muted-foreground">{children}</h3>
      {action}
    </div>
  )
}

const COPY_VERSION_KEY = 'mediprisma.lipidCopyVersion'

/**
 * ④ The English chart note, always previewed. The long version carries each
 * basis row's evidence, the short one only names it; the last choice is kept
 * for the next patient.
 */
function ChartNoteCard({ notes, isEnglish }: { notes: { long: string; short: string }; isEnglish: boolean }) {
  const [long, setLong] = useState(() => {
    try { return window.localStorage.getItem(COPY_VERSION_KEY) !== 'short' } catch { return true }
  })
  const { copied: justCopied, copy } = useCopyToClipboard()
  const [failed, setFailed] = useState(false)
  // What was last copied, and from which version: 「已複製」 shows briefly, and only while it is what the preview shows.
  const [lastCopy, setLastCopy] = useState<{ text: string; long: boolean } | null>(null)
  const pick = (next: boolean) => {
    setLong(next)
    setFailed(false)
    try { window.localStorage.setItem(COPY_VERSION_KEY, next ? 'long' : 'short') } catch { /* storage unavailable */ }
  }
  const text = long ? notes.long : notes.short
  const copied = justCopied && lastCopy?.text === text
  const stale = lastCopy !== null && lastCopy.long === long && lastCopy.text !== text
  const segment = (on: boolean) => cn('min-h-9 px-2.5 text-xs lg:min-h-8', on ? 'bg-primary font-semibold text-primary-foreground' : 'bg-background text-foreground hover:bg-muted')
  return (
    <div className={cn(CARD, 'space-y-2.5')} data-testid="nhi-chart-note">
      <SectionTitle
        index={4}
        action={(
          <>
            <div role="group" aria-label={isEnglish ? 'Note length' : '複製版本'} className="flex overflow-hidden rounded-lg border border-input">
              <button type="button" aria-pressed={long} className={segment(long)} onClick={() => pick(true)}>{isEnglish ? 'Long' : '長版'}</button>
              <button type="button" aria-pressed={!long} className={segment(!long)} onClick={() => pick(false)}>{isEnglish ? 'Short' : '短版'}</button>
            </div>
            <Button
              type="button"
              size="sm"
              className={cn('min-h-9 gap-1.5 px-3 text-sm lg:min-h-8', copied && 'bg-emerald-700 hover:bg-emerald-700')}
              data-testid="nhi-chart-note-copy"
              onClick={async () => {
                const ok = await copy(text)
                setFailed(!ok)
                setLastCopy(ok ? { text, long } : null)
              }}
            >
              {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
              {copied ? (isEnglish ? 'Copied' : '已複製') : (isEnglish ? 'Copy' : '複製')}
            </Button>
          </>
        )}
      >
        {isEnglish ? 'Copy to chart' : '複製到病歷'}
      </SectionTitle>
      {failed ? (
        <p role="alert" className="text-xs text-destructive">
          {isEnglish ? 'Copy failed. Select the text below and copy it manually.' : '複製失敗，請選取下方文字手動複製。'}
        </p>
      ) : stale ? (
        <p role="status" className="text-xs font-medium text-amber-700 dark:text-amber-400" data-testid="nhi-chart-note-stale">
          {isEnglish
            ? 'The assessment has changed since the last copy. Copy again.'
            : '判讀已更新，請重新複製。'}
        </p>
      ) : null}
      <pre
        className="whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/40 px-3 py-2.5 font-sans text-[13px] leading-relaxed"
        data-testid="nhi-chart-note-preview"
        lang="en"
      >
        {text}
      </pre>
    </div>
  )
}

function NhiTable1PanelContent({
  summary,
  locale,
  patientId,
  onAnswer,
  answerProvenance,
  recordSources,
  aiAssist,
  onNavigate,
}: NhiTable1PanelProps) {
  const isEnglish = locale === 'en'
  const chartNoteCopy = useNhiChartNoteCopy(summary, locale)
  // Every step starts folded: the ladder already says where the patient sits.
  const [openTier, setOpenTier] = useState<string | null>(null)
  const allChecks = [...summary.factors, ...summary.metabolicChecks, ...summary.diseaseChecks]
  const tiers = COLUMNS.map((id) => summary.tiers.find((tier) => tier.id === id)).filter(
    (tier): tier is Tier => Boolean(tier),
  )
  if (tiers.length === 0) return null

  const pendingReview = [...new Map(allChecks.filter(check => check.editable).map(check => [check.id, check])).values()]
    .filter(check => check.editable && check.state !== 'unknown'
      && check.origin !== 'physician' && answerProvenance?.[check.id]?.source !== 'manual')
  const reviewAction = onAnswer && pendingReview.length > 0 ? (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="min-h-9 gap-1 px-2 text-xs text-primary lg:min-h-7"
      disabled={aiAssist?.isRunning}
      onClick={() => {
        const reviewedAt = new Date().toISOString()
        for (const check of pendingReview) {
          const prior = answerProvenance?.[check.id]
          onAnswer(check.id, check.state, {
            ...prior,
            source: 'manual',
            manualAction: 'reviewed',
            reviewedAt,
            recordState: prior?.recordState ?? check.state,
            overrides: prior?.source === 'ai' ? 'ai' : 'record',
          })
        }
      }}
    >
      <Check className="h-3.5 w-3.5" aria-hidden="true" />
      {isEnglish ? 'Review current results' : '一鍵覆核目前結果'}
      {`（${pendingReview.length}）`}
    </Button>
  ) : null

  const selected = tiers.find((tier) => tier.selected)
  const selectedIndex = selected ? COLUMNS.indexOf(selected.id as (typeof COLUMNS)[number]) : -1
  const tierName = (tier: Tier) => tier.id === 'none' ? (isEnglish ? '0 factors' : '0 項') : tier.label
  // The ladder is one line at side-by-side width, so its steps drop 「風險」.
  const stepName = (tier: Tier) => isEnglish ? tierName(tier) : tierName(tier).replace(/風險$/, '')
  const ldlOf = (tier: Tier) => goals(tier).ldl?.replace(/^</, '')
  const navigateToEvidence = onNavigate ? (target: ResourceNavTarget) => {
    onNavigate(target.resourceType === 'Observation'
      ? { ...target, reportView: 'cumulative' }
      : target)
  } : undefined
  const forTier = (id: string) => summary.diseaseChecks.filter((check) => check.tier === id)
  const groupsOf = (id: string) => {
    const checks = forTier(id)
    const order: string[] = []
    for (const check of checks) {
      const key = check.group ?? ''
      if (!order.includes(key)) order.push(key)
    }
    return order.map((key) => ({ key, checks: checks.filter((check) => (check.group ?? '') === key) }))
  }
  const criterion = (check: CdssCoverageCheck, inline: 'basis' | 'row' = 'row') => (
    <Criterion
      key={check.id}
      check={check}
      isEnglish={isEnglish}
      onAnswer={onAnswer}
      aiSuggestion={aiAssist?.suggestions[check.id]}
      aiDecision={aiAssist?.decisions[check.id]}
      answerProvenance={answerProvenance?.[check.id]}
      recordSources={recordSources?.[check.id]}
      onNavigate={navigateToEvidence}
      inline={inline}
    />
  )
  // The rows that put the patient in this tier, as the chart note names them:
  // the tier's own disease rows from 高風險 up, the counted factors below it.
  // Compound rows only restate their operands.
  const byId = new Map(summary.diseaseChecks.map((check) => [check.id, check]))
  // 極高風險's two branches: a branch whose anchor disease is not met did not place the patient there.
  const anchorOf = new Map(['cad', 'pad'].map((id) => [byId.get(id)?.group, byId.get(id)] as const))
  const inMetBranch = (check: CdssCoverageCheck) => {
    const anchor = check.group === undefined ? undefined : anchorOf.get(check.group)
    return !anchor || anchor.state === 'yes'
  }
  const basis = !selected ? [] : HIGH_TIERS.includes(selected.id)
    ? [...new Map(forTier(selected.id)
      .filter((check) => check.state === 'yes' && inMetBranch(check))
      .flatMap((check) => check.origin === 'derived'
        ? (OPERANDS[check.id ?? ''] ?? []).map((id) => byId.get(id)).filter((op): op is CdssCoverageCheck => op?.state === 'yes')
        : [check])
      .map((check) => [check.id, check])).values()]
    : summary.factors.filter((check) => check.state === 'yes')
  const goal = goals(selected)
  const latest = summary.latestLipids
  const prescribing = selected?.prescribing ?? []
  const openInfo = tiers.find((tier) => tier.id === openTier)

  return (
    <section className="@container space-y-2.5 px-3 pb-4" aria-label={summary.title} data-testid="nhi-table1-panel">
      <div className={cn(CARD, 'space-y-3')} data-testid="nhi-tier-ladder">
        <SectionTitle
          index={1}
          action={(
            <a className="text-xs text-primary underline underline-offset-2" href={summary.sourceUrl} target="_blank" rel="noreferrer">
              {summary.source}
            </a>
          )}
        >
          {isEnglish ? 'Risk tier' : '風險分級'}
        </SectionTitle>
        <p className="text-[32px] font-bold leading-tight text-primary" data-testid="nhi-selected-tier">
          {selected ? tierName(selected) : isEnglish ? 'Tier not established' : '分級待定'}
        </p>
        <div className="space-y-1">
          <div className="grid grid-cols-6 gap-[3px]" role="group" aria-label={isEnglish ? 'NHI Table 1 tiers' : '健保表一分級'}>
            {tiers.map((tier, index) => {
              const open = openTier === tier.id
              // A tier above the supported one is unresolved, not excluded.
              const possible = !tier.selected && index > selectedIndex
              return (
                <button
                  key={tier.id}
                  type="button"
                  data-nhi-tier={tier.id}
                  aria-expanded={open}
                  aria-label={`${tierName(tier)} · ${tier.status}`}
                  onClick={() => setOpenTier(open ? null : tier.id)}
                  className={cn(
                    'flex h-9 min-w-0 items-center justify-center px-0.5 text-xs leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    index === 0 && 'rounded-l-md',
                    index === tiers.length - 1 && 'rounded-r-md',
                    tier.selected
                      ? 'rounded-[3px] bg-primary text-[13px] font-bold text-primary-foreground ring-2 ring-primary ring-offset-2 ring-offset-card'
                      : possible
                        ? 'bg-[repeating-linear-gradient(135deg,color-mix(in_oklab,var(--primary)_6%,transparent)_0_5px,color-mix(in_oklab,var(--primary)_24%,transparent)_5px_7px)] text-primary'
                        : 'bg-muted text-muted-foreground',
                    open && !tier.selected && 'outline outline-2 outline-offset-1 outline-primary',
                  )}
                >
                  <span className="break-keep">
                    {stepName(tier)}{possible ? '?' : ''}{tier.selected && ldlOf(tier) ? ` ${ldlOf(tier)}` : ''}
                  </span>
                </button>
              )
            })}
          </div>
          <div className="grid grid-cols-6 gap-[3px]" aria-hidden="true">
            {tiers.map((tier) => (
              <span key={tier.id} className={cn('text-center text-[10px] leading-[10px] text-primary', openTier !== tier.id && 'invisible')}>▾</span>
            ))}
          </div>
          {openTier ? null : (
            <p className="text-xs text-muted-foreground">{isEnglish ? 'Select a tier to see its criteria' : '點任一級看該級條件'}</p>
          )}
        </div>
        {openTier && openInfo ? (
          <div className="space-y-2 rounded-lg border border-border bg-muted/30 px-3 py-2.5" data-testid={`nhi-tier-criteria-${openTier}`}>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-sm font-bold tabular-nums">
                {tierName(openInfo)}（LDL-C {ldlOf(openInfo)}）{openInfo.selected ? (isEnglish ? ' · current' : ' · 目前') : ''}
              </p>
              <button type="button" className="min-h-7 text-xs text-primary" onClick={() => setOpenTier(null)}>
                {isEnglish ? 'Collapse' : '收合'}
              </button>
            </div>
            {HIGH_TIERS.includes(openTier) ? groupsOf(openTier).map((group) => (
              <div key={group.key} className="space-y-0.5">
                {group.key ? <p className="pt-1 text-xs font-semibold leading-snug">{group.key}</p> : null}
                {group.checks.map((check) => criterion(check))}
              </div>
            )) : (
              <>
                <p className="text-xs text-muted-foreground">
                  {isEnglish
                    ? 'Confirmed zero, one, and two or more risk factors correspond to no-risk-factor, low-risk, and moderate-risk rows.'
                    : '確認 0、1、≥2 項風險因子，分別對應 0 項、低風險、中風險。'}
                </p>
                <div className="grid gap-x-4 @min-[32rem]:grid-cols-2">{summary.factors.map((check) => criterion(check))}</div>
                <details className="border-t border-border pt-1">
                  <summary className="min-h-11 cursor-pointer py-2 text-xs font-medium text-primary">
                    {isEnglish ? 'Metabolic syndrome components' : '代謝性症候群五項細節'}
                  </summary>
                  <div className="grid gap-x-4 @min-[32rem]:grid-cols-2">{summary.metabolicChecks.map((check) => criterion(check))}</div>
                </details>
              </>
            )}
            <p className="border-t border-border pt-2 text-[11px] text-muted-foreground">
              {isEnglish
                ? '✓ met · ◐ claims record, confirm clinically · ✕ not met · ? not found in the record'
                : '✓ 符合 · ◐ 申報支持，須臨床確認 · ✕ 不符合 · ? 未找到資料'}
            </p>
          </div>
        ) : null}
      </div>

      {aiAssist ? (
        <NhiLipidAiReview
          ai={aiAssist}
          checks={allChecks}
          reviewableCount={selectNhiLipidAiCriteria(allChecks).length}
          patientId={patientId}
          isEnglish={isEnglish}
          onAnswer={onAnswer}
          answerProvenance={answerProvenance}
          onNavigate={navigateToEvidence}
        />
      ) : null}

      <div className="grid gap-2.5 @min-[48rem]:grid-cols-2">
        <div className={cn(CARD, 'space-y-1.5')} data-testid="nhi-tier-basis">
          <SectionTitle index={2} action={reviewAction}>{isEnglish ? 'Basis' : '判定依據'}</SectionTitle>
          {basis.length > 0 ? basis.map((check) => criterion(check, 'basis')) : (
            <p className="py-1.5 text-xs text-muted-foreground">
              {selected
                ? isEnglish ? 'No confirmed criterion' : '尚無已確認條件'
                : isEnglish ? 'The record does not yet place the patient in a tier' : '紀錄尚不足以判定分級'}
            </p>
          )}
        </div>

        <div className={cn(CARD, 'space-y-2.5')} data-testid="nhi-goals">
          <SectionTitle index={3}>{isEnglish ? 'Goal vs current' : '控制目標 vs 現在'}</SectionTitle>
          <div className="grid grid-cols-2 gap-3">
            <GoalRow label="LDL-C" goal={goal.ldl} reading={latest?.ldl} missing={latest ? isEnglish ? 'Not found' : '未找到' : undefined} isEnglish={isEnglish} />
            {goal.nonHdl || latest?.nonHdl ? (
              <GoalRow label="non-HDL-C" goal={goal.nonHdl} reading={latest?.nonHdl} missing={latest ? isEnglish ? 'No same-day TC and HDL-C' : '缺同日 TC、HDL-C' : undefined} isEnglish={isEnglish} />
            ) : null}
          </div>
        </div>
      </div>

      {summary.chartNotes ? <ChartNoteCard notes={summary.chartNotes} isEnglish={isEnglish} /> : (
        <div className={cn(CARD, 'space-y-2')} data-testid="nhi-chart-note">
          <SectionTitle index={4} action={chartNoteCopy.button}>{isEnglish ? 'Copy to chart' : '複製到病歷'}</SectionTitle>
          {chartNoteCopy.copiedNote}
        </div>
      )}

      <div className={cn(CARD, 'space-y-2.5')} data-testid="nhi-drugs">
        <SectionTitle index={5}>{isEnglish ? 'Medication' : '藥物'}</SectionTitle>
        {summary.therapy ? (
          <div className="flex items-baseline gap-2.5">
            <span className="w-14 shrink-0 text-xs text-muted-foreground">{isEnglish ? 'Current' : '目前'}</span>
            <span className="min-w-0 text-sm font-semibold">
              {summary.therapy.value}
              {summary.therapy.duration ? <span className="ml-2 text-xs font-normal text-muted-foreground">{summary.therapy.duration}</span> : null}
            </span>
          </div>
        ) : null}
        {prescribing.length > 0 ? (
          <div className="flex gap-2.5">
            <span className="w-14 shrink-0 pt-2 text-xs text-muted-foreground">{isEnglish ? 'NHI' : '健保可用'}</span>
            <div className="min-w-0 flex-1 space-y-1.5" aria-label={isEnglish ? `NHI prescribing for ${selected ? tierName(selected) : ''}` : `${selected ? tierName(selected) : ''}健保處方規定`}>
              {prescribing.map((step) => <PrescribingRow key={step.text} step={step} isEnglish={isEnglish} />)}
            </div>
          </div>
        ) : null}
        {summary.therapy && ((summary.therapy.timeline?.length ?? 0) > 0 || (summary.therapy.response?.length ?? 0) > 0) ? (
          <details>
            <summary className="min-h-11 cursor-pointer py-2 text-xs font-medium text-primary">
              {isEnglish ? 'Treatment history and LDL-C' : '用藥歷程與 LDL-C'}
            </summary>
            <TherapyResponseChart therapy={summary.therapy} goal={selected ? threshold(selected.initiation) : undefined} locale={locale} />
            {summary.therapy.timeline && summary.therapy.timeline.length > 0 ? (
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                {isEnglish
                  ? 'Prescribing and laboratory records. A span ends at its last prescription, not at a stop; a daily dose appears only where the prescription stated one; and the left edge is where the data window begins, not where treatment did.'
                  : '為處方與檢驗紀錄。一段的結束是最後一筆處方，不代表停藥；每日劑量只在處方本身寫明時顯示；左端是資料窗起點，不是療程起點。'}
              </p>
            ) : null}
          </details>
        ) : null}
      </div>
    </section>
  )
}

/** One rung of the selected tier's prescribing ladder, worded by the pack. */
function PrescribingRow({ step, isEnglish }: { step: PrescribingStep; isEnglish: boolean }) {
  const inUse = hasCurrentMedication(step)
  return (
    <Popover>
      <PopoverTrigger
        data-current-medication={inUse ? 'true' : undefined}
        className={cn(
          'flex min-h-10 w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-sm leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          inUse
            ? 'border-emerald-200 bg-emerald-50 font-semibold text-emerald-950 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100'
            : step.state === 'yes'
              ? 'border-primary/25 bg-primary/5 font-semibold'
              : 'border-border text-foreground hover:bg-muted/50',
        )}
      >
        <span aria-hidden="true" className={cn('w-3 shrink-0 text-center font-semibold', !inUse && step.state !== 'yes' && 'text-muted-foreground')}>{MARK[step.state].glyph}</span>
        <span className="min-w-0 flex-1">{step.text}</span>
        {inUse ? (
          <Badge variant="outline" className="shrink-0 border-emerald-500/40 px-1.5 py-0 text-[11px] text-emerald-700 dark:text-emerald-300">
            {isEnglish ? 'In use' : '使用中'}
          </Badge>
        ) : null}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 space-y-1 text-xs leading-relaxed">
        <p className="text-sm font-medium">{step.text}</p>
        {inUse ? (
          <p className="rounded bg-emerald-500/10 px-2 py-1.5 font-medium text-emerald-800 dark:text-emerald-200">
            {isEnglish
              ? 'A related medication is currently prescribed. The marker below separately indicates whether the full rung is supported.'
              : '目前有相關藥物處方；是否符合這一階的強度、療程與血脂條件，仍依下方判讀。'}
          </p>
        ) : null}
        <p className="text-primary">
          {step.state === 'yes'
            ? isEnglish ? 'Supported by the record' : '紀錄支持走到這一階'
            : step.state === 'no'
              ? isEnglish ? 'Not shown as met in this record; not a contraindication' : '目前紀錄未顯示符合此步驟，不代表禁用或不建議'
              : isEnglish ? 'The record cannot say' : '紀錄無法判讀'}
        </p>
        {step.evidence ? <p className="text-muted-foreground">{step.evidence}</p> : null}
      </PopoverContent>
    </Popover>
  )
}


function ConnectedNhiTable1Panel(props: NhiTable1PanelProps & { patientId: string }) {
  const storedProvenance = useNhiLipidReviewProvenance(props.patientId)
  const answerProvenance = props.answerProvenance ?? storedProvenance
  const criteria = useMemo(() => {
    const checks = [
      ...props.summary.factors,
      ...props.summary.metabolicChecks,
      ...props.summary.diseaseChecks,
    ]
    const selected = selectNhiLipidAiCriteria(checks).filter(
      (check) => answerProvenance[check.id]?.source !== 'manual',
    )
    const selectedIds = new Set(selected.map((check) => check.id))
    for (const check of checks) {
      if (check.editable && answerProvenance[check.id]?.source === 'ai' && !selectedIds.has(check.id)) {
        selected.push(check)
      }
    }
    return selected
  }, [answerProvenance, props.summary.diseaseChecks, props.summary.factors, props.summary.metabolicChecks])
  const aiAssist = useNhiLipidAiAssist({
    patientId: props.patientId,
    criteria,
    locale: props.locale,
  })
  return <NhiTable1PanelContent {...props} aiAssist={aiAssist} answerProvenance={answerProvenance} />
}

/**
 * Keep the renderer usable in development fixtures and static reviews without
 * mounting the application's patient/AI providers. The live CDSS always passes
 * a patient id and therefore takes the connected branch.
 */
export function NhiTable1Panel(props: NhiTable1PanelProps) {
  if (props.aiAssist) return <NhiTable1PanelContent {...props} />
  if (props.patientId) return <ConnectedNhiTable1Panel {...props} patientId={props.patientId} />
  return <NhiTable1PanelContent {...props} />
}
