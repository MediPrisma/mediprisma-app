'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BUNDLE_CHANGED_EVENT } from '@/src/shared/utils/reset-on-bundle-change'
import { AlertTriangle, CheckCircle2, ChevronDown, Info, LoaderCircle, X } from 'lucide-react'
import { useLanguage } from '@/src/application/providers/language.provider'
import { useHospitalCaptureReasons } from '@/src/application/hooks/use-hospital-capture-reasons.hook'
import { STORED_RECORD, useHospitalCaptureReasonText } from './HospitalCaptureReasons'
import { useProgressiveImportStatus } from '@/src/application/hooks/use-progressive-import.hook'
import type { HospitalUnavailableReason } from '@/src/application/stores/progressive-import.store'

const REASON_TEXT: Record<HospitalUnavailableReason, { zh: string; en: string }> = {
  HIS_LOGIN_REQUIRED: { zh: '北榮登入可能過期，請重新登入北榮後再取得', en: 'the hospital (VGHTPE) login may have expired; sign in again, then capture again' },
  HIS_SESSION_BLOCKED: { zh: '北榮連線被拒絕，請重新登入北榮後再取得', en: 'the hospital session was refused; sign in again, then capture again' },
  // HIS_BUSY also covers an identity check HIS could not complete (unmatched identity, 429/5xx, not on the chart page).
  HIS_BUSY: { zh: '北榮暫時無法完成病人身分核對，請稍後重新取得', en: 'the hospital could not verify the patient identity right now; capture again shortly' },
  HIS_PATIENT_SELECTION_REQUIRED: { zh: '北榮查不到相符的病人或有多筆，請在北榮手動選定病人後再取得', en: 'HIS found no matching patient or more than one; select the patient in HIS, then capture again' },
  PATIENT_HIS_MISMATCH: { zh: '北榮選定的病人與雲端不一致，請確認北榮病人後再取得', en: 'the patient selected in HIS does not match the cloud patient; check HIS, then capture again' },
  OUTPATIENT_CAPTURE_FAILED: { zh: '北榮院內資料擷取失敗，請確認北榮病歷頁後再取得', en: 'hospital capture failed; check the HIS chart page, then capture again' },
  HIS_TIMEOUT: { zh: '北榮擷取逾時，請確認北榮病歷頁已就緒後再取得', en: 'hospital capture timed out; check that the HIS chart page is ready, then capture again' },
  INVALID_HIS_RESULT: { zh: '北榮資料傳輸或驗證未通過，請重新取得', en: 'hospital data failed transfer or validation; capture again' },
}

export function ProgressiveImportStatus() {
  const { locale } = useLanguage()
  const current = useProgressiveImportStatus()
  const storedRecord = useHospitalCaptureReasons()?.storedRecord
  const missing = useHospitalCaptureReasonText()
  const english = locale === 'en'
  const textRef = useRef<HTMLSpanElement>(null)
  const [expandedFor, setExpandedFor] = useState<string | null>(null)
  const [overflowing, setOverflowing] = useState(false)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const status = current && statusText(current, english)
  const note = storedRecord ? STORED_RECORD[storedRecord][english ? 1 : 0] : null
  // One row for everything: what this import did, what is missing, and where it read from. Closing or expanding
  // it holds for this capture and wording only; a new run, a new Bundle or new wording shows again, on one line.
  const key = [status?.message, missing, note].filter(Boolean).join('\n')
  const shown = [current?.runId, current?.importId, key].join('\n')
  const expanded = expandedFor === shown
  useEffect(() => {
    const forget = () => { setDismissed(null); setExpandedFor(null) }
    window.addEventListener(BUNDLE_CHANGED_EVENT, forget)
    return () => window.removeEventListener(BUNDLE_CHANGED_EVENT, forget)
  }, [])
  // The chevron appears only when the one line cuts the wording off.
  useLayoutEffect(() => {
    const el = textRef.current
    if (!el) return
    const check = () => setOverflowing(el.scrollWidth > el.clientWidth)
    check()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(check)
    observer.observe(el)
    return () => observer.disconnect()
  }, [shown, expanded, dismissed])
  if (!key || dismissed === shown) return null
  const { waiting = false, warning = false, alert = false } = status ?? {}
  const tone = warning || missing ? 'amber' : waiting || !status ? 'muted' : 'emerald'
  const Icon = waiting ? LoaderCircle : warning || missing ? AlertTriangle : status ? CheckCircle2 : Info
  return <div key={alert ? 'alert' : 'status'} role={alert ? 'alert' : 'status'} aria-live={alert ? 'assertive' : 'polite'}
    className={`flex shrink-0 items-start gap-2 border-b px-3 py-1.5 text-sm ${tone === 'amber' ? 'bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100' : tone === 'muted' ? 'bg-muted/50 text-muted-foreground' : 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100'}`}>
    <Icon aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${waiting ? 'animate-spin motion-reduce:animate-none' : ''}`} />
    <span ref={textRef} className={`min-w-0 flex-1 [word-spacing:0.25rem] ${expanded ? '' : 'truncate'}`}>
      {status && <span>{status.message}</span>}
      {status && missing && ' '}{missing && <span>{missing}</span>}
      {/* Signing in once is all it takes; the link is the only thing here the physician can act on. */}
      {(status || missing) && note && ' '}{note && <span className="opacity-80">{note}{storedRecord === 'signed_out' && <a href="https://opd-ai-agent.mediprisma.tw/" target="_blank" rel="noopener noreferrer" className="ml-1 underline">{english ? 'Sign in to the outpatient assistant' : '登入門診助理'}</a>}</span>}
    </span>
    {(expanded || overflowing) && <button type="button" onClick={() => setExpandedFor(expanded ? null : shown)} aria-expanded={expanded}
      aria-label={expanded ? (english ? 'Show less' : '收合') : (english ? 'Show all' : '展開全文')}
      className="shrink-0 rounded p-0.5 opacity-70 hover:bg-black/5 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:hover:bg-white/10">
      <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} />
    </button>}
    <button type="button" onClick={() => setDismissed(shown)} aria-label={english ? 'Close' : '關閉'}
      className="shrink-0 rounded p-0.5 opacity-70 hover:bg-black/5 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:hover:bg-white/10">
      <X aria-hidden="true" className="h-4 w-4" />
    </button>
  </div>
}

type Current = NonNullable<ReturnType<typeof useProgressiveImportStatus>>

function statusText(current: Current, english: boolean) {
  const waiting = ['waiting', 'reports-pending', 'reports-pending-partial'].includes(current.phase)
  const warning = ['partial', 'failed', 'reports-failed', 'update-failed', 'reports-pending-partial', 'cancelled', 'patient-changed', 'privacy-stale', 'source-unavailable'].includes(current.phase)
  const alert = ['patient-changed', 'source-unavailable'].includes(current.phase)
  const text = current.importId === null ? (english
    ? `Capture stopped before records were loaded (${current.phase}). Check the source and start a new capture.`
    : `資料尚未載入，擷取已停止（${({ cancelled: '已取消', 'patient-changed': '來源病人已變更', 'privacy-stale': '隱私設定已變更', 'source-unavailable': '無法確認來源病人', failed: '取得失敗' } as Record<string, string>)[current.phase]}）；請確認來源後重新取得。`) : {
    waiting: english ? 'Cloud records loaded. Hospital outpatient records are still loading…' : '雲端資料已載入，院內門診資料擷取中…',
    'reports-pending': english ? 'Outpatient records loaded. Test and imaging reports are still loading…' : '門診資料已載入，檢查驗報告擷取中…',
    'reports-pending-partial': english ? 'Some outpatient records loaded. Reports are still loading; check HIS for missing records.' : '部分門診資料已載入，檢查驗報告擷取中；請核對 HIS。',
    'reports-failed': english ? 'Outpatient records remain available. Reports were not fully loaded; check HIS.' : '已載入的門診資料可繼續使用；檢查驗報告未完整載入，請核對 HIS。',
    'update-failed': english ? 'Hospital update did not finish. Previously loaded records remain available; check HIS.' : '院內資料更新未完成；畫面保留先前已載入資料，請核對 HIS。',
    cancelled: english ? 'Capture cancelled. Check the patient and coverage of the records still shown.' : '擷取已取消；畫面保留已載入資料，請核對病人與資料範圍。',
    'patient-changed': english ? 'Source patient changed. This is the previous patient’s chart; do not use it for the current patient.' : '來源病人已變更，已停止補載；畫面仍為先前病人資料，請勿用於目前病人。',
    'privacy-stale': english ? 'Privacy settings changed. Records shown use the previous settings; capture again.' : '隱私設定已變更，已停止補載；畫面資料沿用先前設定，請重新取得。',
    'source-unavailable': english ? 'Source patient could not be verified. Check patient identity before continuing.' : '無法確認來源病人，已停止補載；請先核對病人後重新取得。',
    loaded: english ? 'Hospital outpatient records loaded.' : '已載入院內門診資料',
    empty: english ? 'Hospital lookup completed. No additional outpatient records were available.' : '院內門診查詢完成，無可補入資料。',
    partial: english ? 'Some hospital outpatient records loaded. Check HIS for missing records.' : '已載入部分院內門診資料，請核對 HIS。',
    failed: english ? 'Cloud records are available. Hospital outpatient records were not loaded.' : '雲端資料可繼續使用；院內門診資料未載入。',
  }[current.phase]
  const reason = current.importId !== null && current.phase === 'failed' && current.stage === 'cloud-only' && current.reason
    ? REASON_TEXT[current.reason] : undefined
  const message = reason ? english ? `${text} (${reason.en[0].toUpperCase()}${reason.en.slice(1)}.)` : `${text}（${reason.zh}）` : text
  return { message, waiting, warning, alert }
}
