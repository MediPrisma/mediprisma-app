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
    yes: '是', no: '否', loadingAnswers: '讀取中…',
  },
  en: {
    title: 'Patient questionnaires', total: 'Total', notScored: 'Not scored', answers: 'Answers', unanswered: 'Not answered',
    yes: 'Yes', no: 'No', loadingAnswers: 'Loading…',
  },
} as const
type Strings = (typeof STRINGS)[keyof typeof STRINGS]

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

function Answers({ latest, uid, s }: { latest: PromsRecord; uid: string; s: Strings }) {
  const [form, setForm] = useState<PromsQuestionnaire | null | undefined>(undefined)
  useEffect(() => {
    const controller = new AbortController()
    readPromsQuestionnaire(latest.questionnaire, controller.signal, uid)
      .then(setForm, () => { if (!controller.signal.aborted) setForm(null) })
    return () => controller.abort()
  }, [latest, uid])
  if (form === undefined) return <p className="text-xs text-muted-foreground">{s.loadingAnswers}</p>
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

function Instrument({ records, title, uid, s }: { records: PromsRecord[]; title: string; uid: string; s: Strings }) {
  const [open, setOpen] = useState(false)
  const latest = records[0]
  const oldestFirst = [...records].reverse()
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
      <details onToggle={event => setOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer text-xs text-muted-foreground">{s.answers}</summary>
        {open && <Answers latest={latest} uid={uid} s={s} />}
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
  const [state, setState] = useState<{ key: string; records: PromsRecord[]; titles: Map<string, string> } | null>(null)
  const key = uid && mrn ? `${uid}:${mrn}` : null

  useEffect(() => {
    if (!uid || !mrn || !key) return
    const controller = new AbortController()
    ;(async () => {
      const records = await listPromsResponses(mrn, controller.signal, uid)
      const titles = new Map<string, string>()
      // One questionnaire read per instrument, for its title.
      await Promise.all([...new Map(records.map(item => [item.questionnaire.url, item.questionnaire])).values()].map(async ref => {
        try {
          const form = await readPromsQuestionnaire(ref, controller.signal, uid)
          titles.set(ref.url, form.title ?? form.name ?? ref.url)
        } catch { titles.set(ref.url, ref.url) }
      }))
      if (!controller.signal.aborted) setState({ key, records, titles })
    })().catch(() => { /* unavailable or not permitted: show nothing */ })
    return () => controller.abort()
  }, [uid, mrn, key])

  const groups = useMemo(() => {
    if (!state || state.key !== key) return []
    const byUrl = new Map<string, PromsRecord[]>()
    // Newest filled in first; the server orders by when it received them.
    const sorted = [...state.records].sort((a, b) => Date.parse(b.authored) - Date.parse(a.authored))
    for (const item of sorted) byUrl.set(item.questionnaire.url, [...(byUrl.get(item.questionnaire.url) ?? []), item])
    return [...byUrl.entries()].map(([url, records]) => ({ url, records, title: state.titles.get(url) ?? url }))
  }, [state, key])

  if (!uid || groups.length === 0) return null
  return (
    <FeatureCard title={s.title} featureId="proms">
      <div className="space-y-3">
        {groups.map(group => <Instrument key={group.url} records={group.records} title={group.title} uid={uid} s={s} />)}
      </div>
    </FeatureCard>
  )
}
