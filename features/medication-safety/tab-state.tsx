'use client'

import { useLanguage } from '@/src/application/providers/language.provider'
import { cn } from '@/src/shared/utils/cn.utils'
import type { RightPanelTabState } from '@/src/shared/config/right-panel-tab-state'
import type { MedicationSafetyTab } from './useMedicationSafetyTab'
import { useSafetyTab, type SafetyTab } from './useSafetyTab'

/** The 安全 tab as the right panel shows it: absent with neither AI reminders
 *  nor the hospital service, greyed only when the unreachable service is all
 *  it holds, otherwise one count per source. */
export function useMedicationSafetyTabState(): RightPanelTabState {
  const { locale } = useLanguage()
  const tab = useSafetyTab()
  if (!tab.visible) return { hidden: true }
  const en = locale === 'en'
  const status = [
    tab.reminders.length ? reminderStatus(tab, en) : null,
    tab.ddi.visible ? ddiStatus(tab.ddi, en) : null,
  ].filter(Boolean).join(en ? '; ' : '；')
  return {
    dimmed: tab.ddi.unreachable && !tab.reminders.length,
    status,
    suffix: tab.reminders.length || tab.ddi.count !== null ? <SafetyTabCounts tab={tab} /> : undefined,
  }
}

/** e.g. 「AI 提醒：高 1 項，中、低 2 項」. */
function reminderStatus({ reminders, highReminders }: SafetyTab, en: boolean): string {
  const others = reminders.length - highReminders
  const parts = [
    highReminders ? (en ? `${highReminders} high` : `高 ${highReminders} 項`) : null,
    others ? (en ? `${others} medium or low` : `中、低 ${others} 項`) : null,
  ].filter(Boolean)
  return en ? `AI reminders: ${parts.join(', ')}` : `AI 提醒：${parts.join('，')}`
}

/** e.g. 「DDI：需注意 3 項，另有 1 項未檢核」. */
function ddiStatus(ddi: MedicationSafetyTab, en: boolean): string {
  const name = en ? 'DDI: ' : 'DDI：'
  if (ddi.unreachable) return name + (en ? 'not checked, hospital service unreachable' : '未檢核，連不上院內服務')
  if (ddi.count === null) return name + (en ? 'checking' : '檢核中')
  const main = en ? `${ddi.count} to review` : `需注意 ${ddi.count} 項`
  const rest = ddi.unchecked ? (en ? `, ${ddi.unchecked} not checked` : `，另有 ${ddi.unchecked} 項未檢核`) : ''
  return name + main + rest
}

const badge = 'inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[0.6875rem] font-semibold leading-none tabular-nums'
const quiet = 'bg-muted text-muted-foreground'

/** Two numbers, AI reminders then DDI (named in `status`; the tab has no room
 *  for the words): AI is red only for high severity, DDI amber only
 *  for 避免併用. DDI 0 means nothing to open; its dot means some drugs were not
 *  checked, so 0 does not mean "all clear". */
function SafetyTabCounts({ tab: { ddi, reminders, highReminders } }: { tab: SafetyTab }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5">
      {reminders.length > 0 && (
        <span className={cn(badge, highReminders ? 'bg-red-600 text-white' : quiet)}>
          {highReminders || reminders.length}
        </span>
      )}
      {ddi.count !== null && (
        <span className="inline-flex items-center gap-0.5">
          <span className={cn(badge, ddi.avoid > 0 ? 'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100' : quiet)}>
            {ddi.count}
          </span>
          {ddi.unchecked > 0 && <span className="h-1 w-1 rounded-full bg-muted-foreground" />}
        </span>
      )}
    </span>
  )
}
