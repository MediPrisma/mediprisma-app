'use client'

// 病人自填問卷 (PROMs): the scores stored with each answered questionnaire,
// for the physician's reference. Shown exactly as stored — no rescoring, no
// interpretation, no advice. "Not scored" (too many blanks) stays "not scored",
// never 0. Nothing is shown when the patient has no results, the service is
// unreachable, or the physician may not read them.
//
// Bundled only into /app-hmc (proms-panel-flag.ts).
import { useEffect, useMemo, useState } from 'react'
import { useLanguage } from '@/src/application/providers/language.provider'
import { useAuth } from '@/src/application/providers/auth.provider'
import { usePatient } from '@/src/application/hooks/patient/use-patient-query.hook'
import { FeatureCard } from '@/src/shared/components'
import {
  listPromsResponses, promsAnswerRows, promsAnswerText, promsChartNumber, readPromsQuestionnaire,
  type PromsQuestionnaire, type PromsRecord, type PromsScore,
} from './proms-api'

const STRINGS = {
  'zh-TW': {
    title: '病人自填問卷', total: '總分', notScored: '不計分', answers: '逐題答案', unanswered: '未答',
    yes: '是', no: '否',
  },
  en: {
    title: 'Patient questionnaires', total: 'Total', notScored: 'Not scored', answers: 'Answers', unanswered: 'Not answered',
    yes: 'Yes', no: 'No',
  },
} as const
type Strings = (typeof STRINGS)[keyof typeof STRINGS]

const formKey = (ref: { url: string; version: string }) => `${ref.url}|${ref.version}`

/** The date the patient filled it in, as written (the hospital's local date). */
const day = (iso: string) => iso.slice(0, 10)

function ScoreText({ score, s }: { score: PromsScore; s: Strings }) {
  if (score.status === 'not-scored') {
    return <span>{s.notScored}<span className="text-muted-foreground">（{score.reason}）</span></span>
  }
  const subscales = Object.entries(score.subscales ?? {})
  return (
    <span>
      {s.total} <span className="font-semibold tabular-nums">{score.total}</span>
      {subscales.map(([name, value]) => (
        <span key={name} className="ml-3 text-muted-foreground">{name} <span className="tabular-nums text-foreground">{value}</span></span>
      ))}
    </span>
  )
}

function trendValue(score: PromsScore, s: Strings): string {
  return score.status === 'scored' ? String(score.total) : s.notScored
}

/** Questions in the questionnaire's order; without the questionnaire, the answered ones. */
function Answers({ latest, form, s }: { latest: PromsRecord; form: PromsQuestionnaire | null; s: Strings }) {
  const rows = promsAnswerRows(latest, form)
  const text = (answer: Parameters<typeof promsAnswerText>[0]) =>
    answer.valueBoolean !== undefined ? (answer.valueBoolean ? s.yes : s.no) : promsAnswerText(answer)
  return (
    <ol className="mt-1 space-y-1 text-xs">
      {rows.map((row, index) => (
        <li key={row.linkId} className="flex gap-2">
          <span className="w-5 shrink-0 text-right tabular-nums text-muted-foreground">{index + 1}.</span>
          <span className="min-w-0 flex-1">{row.text}</span>
          <span className={row.answers.length ? 'shrink-0 font-medium' : 'shrink-0 text-muted-foreground'}>
            {row.answers.length ? row.answers.map(text).join('、') : s.unanswered}
          </span>
        </li>
      ))}
    </ol>
  )
}

function Instrument({ records, forms, s }: { records: PromsRecord[]; forms: Map<string, PromsQuestionnaire | null>; s: Strings }) {
  const latest = records[0]
  const oldestFirst = [...records].reverse()
  const form = forms.get(formKey(latest.questionnaire)) ?? null
  const title = form?.title ?? form?.name ?? latest.questionnaire.url
  return (
    <section className="space-y-1 text-sm" data-proms-instrument={latest.questionnaire.url}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-medium">{title}</span>
        <span className="text-xs tabular-nums text-muted-foreground">{day(latest.authored)}</span>
      </div>
      <ScoreText score={latest.score} s={s} />
      {records.length > 1 && (
        <p className="text-xs tabular-nums text-muted-foreground" data-proms-trend>
          {oldestFirst.map((item, index) => (
            <span key={item.submissionId}>
              {index > 0 && ' → '}
              {day(item.authored).slice(5).replace('-', '/')} <span className="text-foreground">{trendValue(item.score, s)}</span>
            </span>
          ))}
        </p>
      )}
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">{s.answers}</summary>
        <Answers latest={latest} form={form} s={s} />
      </details>
    </section>
  )
}

export function PromsCard() {
  const { locale } = useLanguage()
  const s: Strings = STRINGS[locale === 'en' ? 'en' : 'zh-TW']
  const { user, isAnonymous } = useAuth()
  const { patient } = usePatient()
  const uid = user && !isAnonymous ? user.uid : null
  const mrn = promsChartNumber(patient)
  const [state, setState] = useState<{ key: string; records: PromsRecord[]; forms: Map<string, PromsQuestionnaire | null> } | null>(null)
  const key = uid && mrn ? `${uid}:${mrn}` : null

  useEffect(() => {
    if (!uid || !mrn || !key) return
    const controller = new AbortController()
    ;(async () => {
      const records = await listPromsResponses(mrn, controller.signal, uid)
      // One read per questionnaire version, for its title and its questions.
      const forms = new Map<string, PromsQuestionnaire | null>()
      await Promise.all([...new Map(records.map(item => [formKey(item.questionnaire), item.questionnaire])).entries()].map(async ([ref, value]) => {
        forms.set(ref, await readPromsQuestionnaire(value, controller.signal, uid).catch(() => null))
      }))
      if (!controller.signal.aborted) setState({ key, records, forms })
    })().catch(() => { /* unavailable or not permitted: show nothing */ })
    return () => controller.abort()
  }, [uid, mrn, key])

  const groups = useMemo(() => {
    if (!state || state.key !== key) return []
    const byUrl = new Map<string, PromsRecord[]>()
    // Newest filled in first; the server orders by when it received them.
    const sorted = [...state.records].sort((a, b) => Date.parse(b.authored) - Date.parse(a.authored))
    for (const item of sorted) byUrl.set(item.questionnaire.url, [...(byUrl.get(item.questionnaire.url) ?? []), item])
    return [...byUrl.entries()].map(([url, records]) => ({ url, records }))
  }, [state, key])

  if (!uid || groups.length === 0) return null
  return (
    <FeatureCard title={s.title} featureId="proms">
      <div className="space-y-3">
        {groups.map(group => <Instrument key={group.url} records={group.records} forms={state!.forms} s={s} />)}
      </div>
    </FeatureCard>
  )
}
