'use client'

// 病人自填問卷 (PROMs): the scores stored with each answered questionnaire,
// for the physician's reference. Shown exactly as stored — no rescoring, no
// interpretation, no advice. "Not scored" (too many blanks) stays "not scored",
// never 0. Nothing is shown when the patient has no results, the service is
// unreachable, or the physician may not read them.
//
// Bundled only into /app-hmc (proms-panel-flag.ts).
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { useLanguage } from '@/src/application/providers/language.provider'
import { useAuth } from '@/src/application/providers/auth.provider'
import { usePatient } from '@/src/application/hooks/patient/use-patient-query.hook'
import { useOwnDoctorChanging, useOwnDoctorId } from '@/src/application/hooks/use-hospital-capture-reasons.hook'
import { FeatureCard } from '@/src/shared/components'
import {
  listPromsResponses, promsAnswerRows, promsAnswerText, promsSameAnswer, promsChartNumber, promsPhysicianCode, readPromsQuestionnaire,
  type PromsAnswer, type PromsQuestionnaire, type PromsRecord, type PromsScale,
} from './proms-api'

const STRINGS = {
  'zh-TW': {
    title: '病人自填問卷', notScored: '不計分', tooFewAnswers: '作答 {answered}／{questions} 題，少於 {min} 題', unanswered: '未答',
    yes: '是', no: '否',
    selected: '已選', itemScore: '得分',
  },
  en: {
    title: 'Patient questionnaires', notScored: 'Not scored', tooFewAnswers: '{answered} of {questions} answered, fewer than {min}', unanswered: 'Not answered',
    yes: 'Yes', no: 'No',
    selected: 'selected', itemScore: 'Score',
  },
} as const
type Strings = (typeof STRINGS)[keyof typeof STRINGS]

const formKey = (ref: { url: string; version: string }) => `${ref.url}|${ref.version}`

const TAIPEI_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' })
/** The hospital's (Taipei) calendar day the patient filled it in, whatever offset the timestamp carries. */
export const promsDay = (iso: string) => {
  const time = Date.parse(iso)
  return Number.isNaN(time) ? iso.slice(0, 10) : TAIPEI_DAY.format(time)
}
const day = promsDay
/** The day as the row shows it: month/day in the current (Taipei) year, the full date otherwise. */
export const promsRowDay = (iso: string, now = Date.now()) => {
  const value = day(iso)
  return value.slice(0, 4) === TAIPEI_DAY.format(now).slice(0, 4) ? value.slice(5).replace('-', '/') : value
}

/** Why a scale was not scored: the stored reason, spelled out when it is the known 'too few answers'. */
function notScoredReason(scale: Extract<PromsScale, { status: 'notScored' }>, s: Strings): string {
  if (scale.reason === 'tooFewAnswers' && scale.answered !== undefined && scale.questions !== undefined && scale.minAnswered !== undefined) {
    return s.tooFewAnswers.replace('{answered}', String(scale.answered)).replace('{questions}', String(scale.questions)).replace('{min}', String(scale.minAnswered))
  }
  return scale.reason
}

/** Every stored scale of one response: its value, or 不計分 with the stored reason. */
function Scales({ scales, s }: { scales: PromsScale[]; s: Strings }) {
  return (
    <>
      {scales.map(scale => (
        // A stored name may be long: it wraps (on a phone), and a no-break space keeps the score on its last line.
        <span key={scale.id} className={scale.status === 'scored' && !scale.name ? 'whitespace-nowrap text-muted-foreground' : 'text-muted-foreground [overflow-wrap:anywhere]'} data-proms-scale={scale.id}>
          {scale.name ? `${scale.name}\u00a0` : `${scale.id} `}
          {scale.status === 'scored'
            ? <span className="whitespace-nowrap font-semibold tabular-nums text-foreground">{scale.value}</span>
            : <span className="text-foreground">{s.notScored}<span className="text-muted-foreground">（{notScoredReason(scale, s)}）</span></span>}
        </span>
      ))}
    </>
  )
}

/** One row per scale any response carries (the latest response's first), oldest to newest; a response without that scale is skipped. */
function Trend({ records, s }: { records: PromsRecord[]; s: Strings }) {
  const oldestFirst = [...records].reverse()
  const ids = [...new Set(records.flatMap(item => item.scales.map(scale => scale.id)))]
  return (
    <div className="space-y-0.5 text-xs tabular-nums text-muted-foreground" data-proms-trend>
      {ids.map(id => {
        const points = oldestFirst.flatMap(item => {
          const scale = item.scales.find(entry => entry.id === id)
          return scale ? [{ key: item.submissionId, day: day(item.authored).slice(5).replace('-', '/'), text: scale.status === 'scored' ? String(scale.value) : `${s.notScored}（${notScoredReason(scale, s)}）` }] : []
        })
        if (points.length < 2) return null
        // Labelled like the line above: the newest stored name, else the id.
        const name = records.flatMap(item => item.scales).find(scale => scale.id === id && scale.name)?.name
        return (
          <p key={id} data-proms-trend-scale={id}>
            {ids.length > 1 && <span>{name ?? id}：</span>}
            {points.map((point, index) => (
              <span key={point.key}>{index > 0 && ' → '}{point.day} <span className="text-foreground">{point.text}</span></span>
            ))}
          </p>
        )
      })}
    </div>
  )
}

/** Questions in the questionnaire's order; without the questionnaire, the answered ones. */
function Answers({ latest, form, s }: { latest: PromsRecord; form: PromsQuestionnaire | null; s: Strings }) {
  const rows = promsAnswerRows(latest, form)
  const text = (answer: Parameters<typeof promsAnswerText>[0]) =>
    answer.valueBoolean !== undefined ? (answer.valueBoolean ? s.yes : s.no) : promsAnswerText(answer)
  return (
    <ol className="mt-1 space-y-1 text-xs">
      {rows.map((row, index) => {
        const counted = latest.itemScores.get(row.linkId)
        const score = counted === undefined ? null : <ItemScore value={counted} s={s} />
        return (
          <li key={row.linkId} className="flex gap-2" data-proms-answer={row.linkId}>
            <span className="w-5 shrink-0 text-right tabular-nums text-muted-foreground">{index + 1}.</span>
            {row.options
              ? <ChoiceAnswer row={{ ...row, options: row.options }} text={text} score={score} s={s} />
              : <>
                  <span className="min-w-0 flex-1">{row.text}</span>
                  <span className={row.answers.length ? 'shrink-0 font-medium' : 'shrink-0 text-muted-foreground'}>
                    {row.answers.length ? row.answers.map(text).join('、') : s.unanswered}
                  </span>
                  {score}
                </>}
          </li>
        )
      })}
    </ol>
  )
}

/** The question's stored counted value, as stored; shown only when the record carries one. */
function ItemScore({ value, s }: { value: number; s: Strings }) {
  return (
    <span className="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground" data-proms-item-score>
      {s.itemScore} <span className="font-semibold text-foreground">{value}</span>
    </span>
  )
}

/** Every choice of the question in the questionnaire's order, the patient's marked with a check (not by colour alone). */
function ChoiceAnswer({ row, text, score, s }: {
  row: ReturnType<typeof promsAnswerRows>[number] & { options: PromsAnswer[] }; text: (answer: PromsAnswer) => string; score: ReactNode; s: Strings
}) {
  // An answer the questionnaire does not list (should not happen) stays visible, marked as chosen.
  const extra = row.answers.filter(answer => !row.options.some(option => promsSameAnswer(answer, option)))
  const chips = [
    ...row.options.map(option => ({ value: option, chosen: row.answers.some(answer => promsSameAnswer(answer, option)) })),
    ...extra.map(value => ({ value, chosen: true })),
  ]
  return (
    <div className="min-w-0 flex-1">
      <div className="flex gap-2">
        <span className="min-w-0 flex-1">{row.text}</span>
        {!row.answers.length && <span className="shrink-0 text-muted-foreground">{s.unanswered}</span>}
        {score}
      </div>
      <ul className="mt-0.5 flex flex-wrap gap-1">
        {chips.map((chip, index) => (
          <li key={index} data-proms-option-chosen={chip.chosen || undefined}
            className={chip.chosen
              ? 'inline-flex items-center gap-0.5 rounded border border-foreground/70 bg-muted px-1.5 font-semibold text-foreground'
              : 'rounded border border-border px-1.5 text-muted-foreground'}>
            {chip.chosen && <Check className="size-3 shrink-0" aria-hidden="true" />}
            {text(chip.value)}
            {chip.chosen && <span className="sr-only">（{s.selected}）</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** One line per questionnaire: name, scores and date; opening it shows the trend and every answer. */
function Instrument({ records, forms, s }: { records: PromsRecord[]; forms: Map<string, PromsQuestionnaire | null>; s: Strings }) {
  const latest = records[0]
  const form = forms.get(formKey(latest.questionnaire)) ?? null
  const title = form?.title ?? form?.name ?? latest.questionnaire.url
  return (
    <details className="group py-1.5 text-sm" data-proms-instrument={latest.questionnaire.url}>
      <summary className="flex cursor-pointer list-none items-baseline gap-x-2 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight className="mt-[3px] size-3.5 shrink-0 self-start text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span className="font-semibold [overflow-wrap:anywhere]">{title}</span>
          <Scales scales={latest.scales} s={s} />
        </span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{promsRowDay(latest.authored)}</span>
      </summary>
      <div className="mt-1 space-y-1 pl-5">
        {records.length > 1 && <Trend records={records} s={s} />}
        <Answers latest={latest} form={form} s={s} />
      </div>
    </details>
  )
}

export function PromsCard() {
  const { locale } = useLanguage()
  const s: Strings = STRINGS[locale === 'en' ? 'en' : 'zh-TW']
  const { user, isAnonymous } = useAuth()
  const { patient } = usePatient()
  const uid = user && !isAnonymous ? user.uid : null
  const mrn = promsChartNumber(patient)
  // The HIS doctor code 北榮懷爾抓抓 handed over; a different code asks again.
  const physicianCode = promsPhysicianCode(useOwnDoctorId())
  const [state, setState] = useState<{ key: string; records: PromsRecord[]; forms: Map<string, PromsQuestionnaire | null> } | null>(null)
  // Between two records the patient here is still the last one: wait, so no chart number goes out with another record's doctor.
  const changing = useOwnDoctorChanging()
  const key = uid && mrn && !changing ? `${uid}:${mrn}:${physicianCode ?? ''}` : null

  useEffect(() => {
    if (!uid || !mrn || !key) return
    const controller = new AbortController()
    ;(async () => {
      const records = await listPromsResponses(mrn, controller.signal, uid, physicianCode)
      // One read per questionnaire version, for its title and its questions.
      const forms = new Map<string, PromsQuestionnaire | null>()
      await Promise.all([...new Map(records.map(item => [formKey(item.questionnaire), item.questionnaire])).entries()].map(async ([ref, value]) => {
        forms.set(ref, await readPromsQuestionnaire(value, controller.signal, uid).catch(() => null))
      }))
      if (!controller.signal.aborted) setState({ key, records, forms })
    })().catch(() => { /* unavailable or not permitted: show nothing */ })
    return () => controller.abort()
  }, [uid, mrn, physicianCode, key])

  const groups = useMemo(() => {
    if (!state || state.key !== key) return []
    const byUrl = new Map<string, PromsRecord[]>()
    // Newest filled in first; the server orders by when it received them.
    const sorted = [...state.records].sort((a, b) => Date.parse(b.authored) - Date.parse(a.authored))
    // A patient may send the same questionnaire again the same day to change
    // their answers (proms#29): only the last one sent that day counts.
    const seen = new Set<string>()
    for (const item of sorted) {
      const once = `${item.questionnaire.url}|${day(item.authored)}`
      if (seen.has(once)) continue
      seen.add(once)
      byUrl.set(item.questionnaire.url, [...(byUrl.get(item.questionnaire.url) ?? []), item])
    }
    return [...byUrl.entries()].map(([url, records]) => ({ url, records }))
  }, [state, key])

  if (!uid || groups.length === 0) return null
  return (
    <FeatureCard title={s.title} featureId="proms">
      <div className="divide-y divide-border">
        {groups.map(group => <Instrument key={group.url} records={group.records} forms={state!.forms} s={s} />)}
      </div>
    </FeatureCard>
  )
}
