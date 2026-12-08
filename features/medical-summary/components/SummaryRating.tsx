'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Check, ThumbsDown, ThumbsUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { useLanguage } from '@/src/application/providers/language.provider'
import { isCollectorSite, postSummaryRatingEvent, sendSummaryFeedbackReport, sendSummaryRatingEvent, summaryRatingEvent } from '@/src/application/telemetry/summary-report'
import { SUMMARY_FEEDBACK_NOTE_MAX, SUMMARY_FEEDBACK_REASONS, type SummaryRatingEvent } from '@/src/shared/contracts/collector-event'
import type { MedicalSummaryGeneration } from '@/src/core/entities/medical-summary.entity'
import type { AiExecutionDiagnosticRecord } from '@/src/shared/utils/ai-execution-diagnostics'

const subscribe = () => () => {}
const serverSite = () => false
const REASONS = SUMMARY_FEEDBACK_REASONS
type SummaryFeedbackReason = typeof SUMMARY_FEEDBACK_REASONS[number]
const SUMMARY_FEEDBACK_NOTE_MAX_LENGTH = SUMMARY_FEEDBACK_NOTE_MAX
const BUTTON_CLASSES = 'h-[44px] w-[44px] shrink-0 p-0 shadow-none hover:shadow-none lg:h-7 lg:w-7 @max-[36rem]:h-10 @max-[36rem]:w-10'

type Rating = 'up' | 'down' | null
// withdrawn: a sent thumbs-down was taken back. withdrawFailed: taking a rating back was not accepted.
type Status = 'idle' | 'sending' | 'sent' | 'failed' | 'withdrawn' | 'withdrawFailed'

/** One line of plain text within the contract: no control or bidi characters, at most 200 characters. */
export function cleanFeedbackNote(note: string): string | undefined {
  const text = note.replace(/[؜‎‏‪-‮⁦-⁩]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim()
  let cut = ''
  for (const char of text) {
    if (cut.length + char.length > SUMMARY_FEEDBACK_NOTE_MAX_LENGTH) break
    cut += char
  }
  return cut.trim() || undefined
}

/**
 * The run a rating can name: a live run whose diagnostics are still in this page's memory. A result
 * restored after a reload (cached summary or version history) has none, so it has nothing to report.
 */
export function ratableRunId(generation: MedicalSummaryGeneration | undefined, records: AiExecutionDiagnosticRecord[]): string | undefined {
  const runId = generation?.source === 'live' ? generation.diagnosticRunId : undefined
  return runId && records.some(record => record.technical?.run_id === runId) ? runId : undefined
}

/**
 * 讚／倒讚 for the summary run on screen (北榮 entry only). A thumbs-up sends a rating event; a
 * thumbs-down opens the problem-type panel and, on 送出, sends the run itself as a user_feedback
 * report. Cancelling sends nothing. Pressing 讚 again, or 倒讚 again once its report was sent, takes the
 * rating back with a `none` event; the button stays selected until the Collector accepts it. The
 * rating belongs to `runId`: another run starts unrated.
 */
export function SummaryRating({ runId, records }: { runId: string; records: AiExecutionDiagnosticRecord[] }) {
  const { t } = useLanguage()
  const ms = t.medicalSummary
  const eligible = useSyncExternalStore(subscribe, isCollectorSite, serverSite)
  const [ratedRun, setRatedRun] = useState(runId)
  const [rating, setRating] = useState<Rating>(null)
  const [status, setStatus] = useState<Status>('idle')
  const [open, setOpen] = useState(false)
  const [previous, setPrevious] = useState<Rating>(null)
  // A withdrawal that failed stays pending while the thumbs-down panel is open, so cancelling restores it.
  const [previousStatus, setPreviousStatus] = useState<Status>('idle')
  const [reasons, setReasons] = useState<SummaryFeedbackReason[]>([])
  const [note, setNote] = useState('')
  const currentRun = useRef(runId)
  const downRef = useRef<HTMLButtonElement>(null)
  // One thumbs-down keeps one rating event: resending its report never records a second rating.
  const downEvent = useRef<{ run: string; event: SummaryRatingEvent; accepted: Promise<boolean> } | null>(null)
  // A withdrawal that was not accepted resends the same event on the next press.
  const withdrawal = useRef<{ run: string; event: SummaryRatingEvent } | null>(null)
  const withdrawing = useRef(false)
  useEffect(() => { currentRun.current = runId }, [runId])
  if (ratedRun !== runId) {
    // A regenerated run or another version or patient is unrated.
    setRatedRun(runId); setRating(null); setStatus('idle'); setOpen(false); setReasons([]); setNote('')
  }
  if (!eligible) return null

  const withdraw = async (from: 'up' | 'down') => {
    const run = runId
    if (withdrawal.current?.run !== run) {
      const event = summaryRatingEvent('none', run)
      withdrawal.current = event ? { run, event } : null
    }
    const event = withdrawal.current?.event
    withdrawing.current = true
    const accepted = event ? await postSummaryRatingEvent(event) : false
    withdrawing.current = false
    if (currentRun.current !== run) return
    if (!accepted) { setStatus('withdrawFailed'); return }
    withdrawal.current = null; downEvent.current = null
    setRating(null); setStatus(from === 'down' ? 'withdrawn' : 'idle')
  }
  const rateUp = () => {
    if (withdrawing.current) return
    if (rating === 'up') { void withdraw('up'); return }
    setStatus('idle')
    downEvent.current = null
    withdrawal.current = null
    setRating('up')
    sendSummaryRatingEvent('up', runId)
  }
  const cancel = () => { setOpen(false); setRating(previous); setStatus(previousStatus) }
  const rateDown = () => {
    if (open) { cancel(); return }
    if (withdrawing.current) return
    if (rating === 'down' && (status === 'sent' || status === 'withdrawFailed')) { void withdraw('down'); return }
    if (rating === 'down' && status !== 'failed') return
    setPrevious(rating === 'down' ? null : rating)
    setPreviousStatus(rating === 'up' && status === 'withdrawFailed' ? status : 'idle')
    if (status !== 'failed') { setReasons([]); setNote(''); downEvent.current = null }
    setRating('down'); setStatus('idle'); setOpen(true)
  }
  const submit = async () => {
    const run = runId
    const feedback = { rating: 'down' as const, reasons: REASONS.filter(r => reasons.includes(r)), ...(cleanFeedbackNote(note) ? { note: cleanFeedbackNote(note) } : {}) }
    setOpen(false); setStatus('sending')
    withdrawal.current = null
    const prior = downEvent.current?.run === run ? downEvent.current : null
    if (prior) {
      // A retry after the report failed: resend the same rating event only if it was not accepted.
      downEvent.current = { ...prior, accepted: prior.accepted.then(ok => ok || postSummaryRatingEvent(prior.event)) }
    } else {
      const event = summaryRatingEvent('down', run)
      downEvent.current = event ? { run, event, accepted: postSummaryRatingEvent(event) } : null
    }
    const accepted = await sendSummaryFeedbackReport(records, run, feedback)
    if (currentRun.current === run) setStatus(accepted ? 'sent' : 'failed')
  }

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <span aria-hidden="true" className="h-5 w-px shrink-0 bg-border" />
      <Button type="button" size="icon" variant={rating === 'up' ? 'secondary' : 'outline'} className={BUTTON_CLASSES}
        aria-label={ms.ratingHelpful} title={ms.ratingHelpful} aria-pressed={rating === 'up'} onClick={rateUp}>
        <ThumbsUp aria-hidden="true" className={`h-3.5 w-3.5 ${rating === 'up' ? 'fill-current' : ''}`} />
      </Button>
      <Popover open={open} onOpenChange={next => { if (!next) cancel() }}>
        <PopoverAnchor asChild>
          <Button ref={downRef} type="button" size="icon" variant={rating === 'down' ? 'secondary' : 'outline'} className={BUTTON_CLASSES}
            aria-label={ms.ratingProblem} title={ms.ratingProblem} aria-pressed={rating === 'down'} aria-expanded={open}
            aria-haspopup="dialog" onClick={rateDown}>
            <ThumbsDown aria-hidden="true" className={`h-3.5 w-3.5 ${rating === 'down' ? 'fill-current' : ''}`} />
          </Button>
        </PopoverAnchor>
        <PopoverContent align="end" role="dialog" aria-label={ms.ratingPanelTitle} className="w-[min(calc(100vw-1rem),22rem)] space-y-3 p-3"
          onInteractOutside={event => { if (downRef.current?.contains(event.target as Node)) event.preventDefault() }}>
          <div>
            <p className="text-sm font-semibold text-foreground">{ms.ratingPanelTitle}</p>
            <p className="text-xs text-muted-foreground">{ms.ratingPanelHint}</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {REASONS.map(reason => {
              const selected = reasons.includes(reason)
              return (
                <Button key={reason} type="button" size="sm" variant={selected ? 'secondary' : 'outline'} aria-pressed={selected}
                  className={`min-h-[44px] gap-1 px-2 text-xs font-normal shadow-none hover:shadow-none lg:min-h-8 ${selected ? 'border-primary text-foreground' : ''}`}
                  onClick={() => setReasons(list => selected ? list.filter(r => r !== reason) : [...list, reason])}>
                  {selected ? <Check aria-hidden="true" className="h-3.5 w-3.5" /> : null}
                  {ms.ratingReasons[reason]}
                </Button>
              )
            })}
          </div>
          <Input value={note} onChange={event => setNote(event.target.value)} maxLength={SUMMARY_FEEDBACK_NOTE_MAX_LENGTH}
            placeholder={ms.ratingNoteLabel} aria-label={ms.ratingNoteLabel} className="h-[44px] text-sm lg:h-8" />
          <p className="text-xs text-muted-foreground">{ms.ratingDisclosure}</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" className="min-h-[44px] lg:min-h-8" onClick={cancel}>{ms.ratingCancel}</Button>
            <Button type="button" size="sm" className="min-h-[44px] lg:min-h-8" onClick={() => void submit()}>{ms.ratingSubmit}</Button>
          </div>
        </PopoverContent>
      </Popover>
      {status !== 'idle' && status !== 'sending' ? (
        <span role="status" className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">
          {status === 'sent' ? ms.ratingSent : status === 'withdrawn' ? ms.ratingWithdrawn : ms.ratingFailed}
        </span>
      ) : null}
    </div>
  )
}
