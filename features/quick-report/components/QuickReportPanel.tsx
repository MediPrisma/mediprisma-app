"use client"

// The header's 回報 panel (#645). 資料錯誤 is the cumulative report's own
// lab-data report (useLabDataReportDraft); the other three are 問題回報.
import { useState } from "react"
import { AlertCircle, Check, Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { useAuth } from "@/src/application/providers/auth.provider"
import { useClinicalData } from "@/src/application/hooks/clinical-data/use-clinical-data-query.hook"
import { useFhirContext } from "@/src/application/hooks/chat/use-fhir-context.hook"
import { useAppVersion } from "@/src/shared/hooks/use-app-version.hook"
import { cn } from "@/src/shared/utils/cn.utils"
import { ConnectionTest, useLabDataReportDraft } from "@/features/lab-data-report/components/LabDataReportDialog"
import { useLabDataReportSourceStore } from "@/features/lab-data-report/report-source.store"
import { LAB_DATA_REPORT_MAX_DESCRIPTION, LAB_DATA_REPORT_PROBLEM_TYPES } from "@/features/lab-data-report/types"
import type { ReportScreenshot } from "../screenshot"
import { sendFeedbackInBackground, type QuickFeedbackType } from "../send-feedback-in-background"

type Category = "data" | QuickFeedbackType
const CATEGORIES: readonly Category[] = ["data", "ai", "ui", "other"]
const DELIVERIES = ["team-and-institution", "institution", "connection-test"] as const
const NONE: readonly any[] = []
const ERROR_ID = "quick-report-description-error"

const fill = (template: string | undefined, values: Record<string, string | number>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`{${key}}`, String(value)), template ?? "")
const chip = (pressed: boolean) => cn(
  "inline-flex min-h-8 items-center gap-1 rounded-md border px-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50 max-md:min-h-11",
  pressed ? "border-primary bg-primary/10 font-medium text-primary" : "border-border text-foreground hover:bg-muted/50",
)

export function QuickReportPanel({ open, onOpenChange, screenshot, onAttachScreenshot }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  screenshot: ReportScreenshot
  /** Ticked: take the screenshot; unticked: drop it. */
  onAttachScreenshot: (attach: boolean) => void
}) {
  const shot = screenshot.status === "ready" ? screenshot : undefined
  // A picture whose masking did not finish goes to the hospital's own
  // Gateway only (資料錯誤 on the 北榮 route); never to the team or by e-mail.
  const institutionOnly = !!shot && !shot.masked
  // The cumulative report mounts on its first visit; before that, the same
  // rows straight from the record (in the default panel order and naming).
  const source = useLabDataReportSourceStore((state) => state.source)
  const { observations = NONE } = useClinicalData()
  const draft = useLabDataReportDraft({
    open,
    onOpenChange,
    panels: source?.panels ?? NONE,
    observations: source?.observations ?? observations,
    nameMode: source?.nameMode ?? "standardized",
    screenshot: shot?.image,
    screenshotInstitutionOnly: institutionOnly,
  })
  const { t, locale, strings: lab, description, setDescription, descriptionIssues } = draft
  const strings = ((t as any).quickReport ?? {}) as Record<string, any>
  const feedback = (t as any).feedback as Record<string, any> | undefined
  const { user } = useAuth()
  const { fhirServerUrl } = useFhirContext()
  const appVersion = useAppVersion()
  const [category, setCategory] = useState<Category | null>(null)
  const [feedbackConfirmOpen, setFeedbackConfirmOpen] = useState(false)
  const isData = category === "data"
  const testing = isData && draft.testingConnection
  // Only 資料錯誤 (needs rows) on the 北榮 route with its Gateway set up can take it.
  const institutionPossible = draft.deliveryOffered && draft.institutionReady && draft.rowCount > 0
  const toInstitution = institutionPossible && isData && draft.destinations.includes("institution")
  // Not attached where it cannot go: said like a failed capture.
  const withheld = institutionOnly && (!institutionPossible || (category !== null && !toInstitution))
  const image = shot && !institutionOnly ? shot.image : undefined

  const requestSend = () => {
    // Enter in the note waits for a ticked screenshot, like 送出.
    if (!category || descriptionIssues.length > 0 || screenshot.status === "capturing") return
    if (isData) return draft.requestSend()
    setFeedbackConfirmOpen(true)
  }

  const confirm = () => {
    if (isData) return draft.send()
    setFeedbackConfirmOpen(false)
    void sendFeedbackInBackground({
      issueType: category as QuickFeedbackType,
      description: description.trim(),
      // Signed out: no email (optional once mediprisma-firebase-backend#13 lands).
      email: user?.email ?? "",
      images: image ? [image] : [],
      fhirServerUrl,
      appVersion,
    }, {
      sending: lab.backgroundSending,
      successTitle: feedback?.successTitle,
      reportId: feedback?.reportId,
      copyId: lab.copyId,
      retry: lab.retry,
      failure: (status) => status === "timeout" ? feedback?.errorTimeout : feedback?.errorMessage,
    })
    onOpenChange(false)
  }

  const descriptionError = descriptionIssues.length > 0
    ? fill(lab.descriptionBlocked, {
      kinds: descriptionIssues.map((kind) => lab.identifierKinds?.[kind] ?? kind).join(locale === "en" ? ", " : "、"),
    })
    : null

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent data-report-exclude="" className="flex max-h-[92dvh] flex-col gap-3 p-4 max-md:max-w-[calc(100%-1rem)] sm:max-w-md">
          <DialogHeader className="pr-8 text-left">
            <DialogTitle className="text-base">{strings.title}</DialogTitle>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
            <div role="group" aria-label={strings.title} className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={category === option}
                  disabled={option === "data" && draft.rowCount === 0}
                  onClick={() => setCategory(option)}
                  className={chip(category === option)}
                >
                  {category === option && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                  {strings.categories?.[option]}
                </button>
              ))}
            </div>

            {isData && draft.deliveryOffered && (
              <fieldset className="flex flex-wrap gap-x-4">
                <legend className="mb-1 text-xs font-medium text-muted-foreground">{lab.deliveryLegend}</legend>
                {DELIVERIES.map((option) => (
                  <label key={option} className="flex min-h-8 cursor-pointer items-center gap-2 text-sm max-md:min-h-11">
                    <input
                      type="radio"
                      name="quick-report-delivery"
                      checked={draft.delivery === option}
                      onChange={() => draft.setDelivery(option)}
                      className="h-4 w-4 shrink-0 accent-primary"
                    />
                    {lab.deliveryOptions?.[option]}
                  </label>
                ))}
              </fieldset>
            )}

            {testing ? <ConnectionTest connection={draft.connection} strings={lab} /> : category && (
              <>
                {isData && (
                  <fieldset className="flex flex-wrap gap-1.5">
                    <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{lab.problemLegend}</legend>
                    {LAB_DATA_REPORT_PROBLEM_TYPES.map((type) => {
                      const pressed = draft.problemType === type
                      return (
                        <button key={type} type="button" aria-pressed={pressed} onClick={() => draft.setProblemType(pressed ? null : type)} className={chip(pressed)}>
                          {pressed && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                          {lab.problemTypes?.[type]}
                        </button>
                      )
                    })}
                  </fieldset>
                )}
                {isData && draft.rawOffered && (
                  <label className="flex items-center gap-2 text-sm max-md:min-h-11">
                    <Checkbox checked={draft.includeRaw} onCheckedChange={(checked) => draft.setIncludeRaw(checked === true)} />
                    {lab.includeRaw}
                  </label>
                )}
                <Textarea
                  rows={1}
                  aria-label={strings.descriptionPlaceholder}
                  placeholder={strings.descriptionPlaceholder}
                  value={description}
                  maxLength={LAB_DATA_REPORT_MAX_DESCRIPTION}
                  onChange={(event) => setDescription(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return
                    event.preventDefault()
                    requestSend()
                  }}
                  aria-invalid={descriptionError ? true : undefined}
                  aria-describedby={descriptionError ? ERROR_ID : undefined}
                  className="max-h-40 min-h-9 py-1.5"
                />
                {descriptionError && (
                  <p id={ERROR_ID} className="flex items-start gap-1 text-xs text-destructive" role="alert">
                    <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {descriptionError}
                  </p>
                )}
              </>
            )}
            {!testing && <label className="flex items-center gap-2 text-sm max-md:min-h-11">
              <Checkbox
                checked={screenshot.status === "capturing" || (!!shot && !withheld)}
                onCheckedChange={(checked) => onAttachScreenshot(checked === true)}
              />
              {strings.screenshotOptIn}
            </label>}
            {testing ? null : shot && !withheld ? (
              <div className="flex items-end gap-2">
                <img src={shot.url} alt={institutionOnly ? strings.screenshotUnmaskedAlt : strings.screenshotAlt} className="h-24 w-fit rounded-md border border-border" />
                {institutionOnly && <p className="text-xs text-destructive">{strings.screenshotUnmasked}</p>}
              </div>
            ) : screenshot.status !== "off" && (
              <p className="flex items-center gap-1 text-xs text-muted-foreground" role="status">
                {screenshot.status === "capturing" && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                {screenshot.status === "capturing" ? strings.screenshotCapturing
                  : fill(strings.screenshotFailed, { reason: screenshot.status === "failed" ? screenshot.reason : "not-masked" })}
              </p>
            )}
          </div>

          <DialogFooter className="shrink-0 max-md:flex-col-reverse sm:justify-end">
            <Button
              type="button"
              onClick={testing ? () => { void draft.runConnectionTest() } : requestSend}
              disabled={testing
                ? draft.connection.status === "testing"
                : !category || screenshot.status === "capturing" || (isData && (draft.rowCount === 0 || draft.institutionBlocked))}
              className="max-md:h-11 max-md:w-full"
            >
              {testing ? lab.testConnection : strings.send}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={isData ? draft.confirmOpen : feedbackConfirmOpen} onOpenChange={isData ? draft.setConfirmOpen : setFeedbackConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{lab.confirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {[
                isData ? fill(draft.includeValues ? lab.confirmWithValues : lab.confirmWithoutValues, { count: draft.rowCount }) : strings.confirmFeedback,
                isData && draft.confirmDestination,
                isData && draft.wantsRaw && draft.raw.status === "reading" && lab.confirmRawReading,
                isData && draft.payload.rawSource && fill(lab.confirmRaw, { count: draft.payload.rawSource.rows.length }),
                isData && draft.payload.rawSourceError && fill(lab.confirmRawMissing, {
                  reason: lab.rawErrors?.[draft.payload.rawSourceError] ?? draft.payload.rawSourceError,
                }),
                image ? strings.confirmScreenshot : institutionOnly && toInstitution && strings.confirmScreenshotUnmasked,
              ].filter(Boolean).map((line) => <span key={String(line)} className="block">{line}</span>)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="max-md:flex-col-reverse max-md:gap-2">
            <AlertDialogCancel className="max-md:h-11">{lab.confirmBack}</AlertDialogCancel>
            <AlertDialogAction className="max-md:h-11" onClick={confirm}>{lab.confirmSend}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
