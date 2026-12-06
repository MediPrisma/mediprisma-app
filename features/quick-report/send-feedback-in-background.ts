// AI 或建議有誤／畫面或操作／其他 from the header's 回報 panel, sent to the
// existing 問題回報 endpoint after the panel has closed. As with the lab-data
// report, the answer is one toast: the report id, or the reason with 重試
// (the same request again, same report id).
import { toast } from "sonner"
import { getFeedbackRequestHeaders } from "@/src/application/feedback/feedback-request-headers"
import { detectLaunchSource } from "@/src/application/telemetry/launch-context"
import { FEEDBACK_TIMEOUT_MS, createFeedbackReportId, feedbackSystemInfo, feedbackUrl } from "@/features/feedback/submit-feedback"

export type QuickFeedbackType = "ai" | "ui" | "other"
type Failure = number | "timeout" | "network"

export interface QuickFeedbackStrings {
  sending: string
  successTitle: string
  /** `{id}` is the report id. */
  reportId: string
  copyId: string
  retry: string
  failure: (status: Failure) => string
}

async function post(body: { reportId: string }): Promise<{ ok: true; reportId: string } | { ok: false; status: Failure }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FEEDBACK_TIMEOUT_MS)
  try {
    const response = await fetch(feedbackUrl(), {
      method: "POST",
      headers: await getFeedbackRequestHeaders(),
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const result = await response.json().catch(() => ({})) as { success?: boolean; emailSent?: boolean; reportId?: string }
    if (!response.ok || result.success !== true || result.emailSent === false) return { ok: false, status: response.status }
    return { ok: true, reportId: result.reportId || body.reportId }
  } catch (error) {
    return { ok: false, status: error instanceof DOMException && error.name === "AbortError" ? "timeout" : "network" }
  } finally {
    clearTimeout(timer)
  }
}

export async function sendFeedbackInBackground(
  report: {
    issueType: QuickFeedbackType
    description: string
    email: string
    /** The panel's screenshot, as one 問題回報 image. */
    images: { contentType: string; data: string }[]
    fhirServerUrl?: string | null
    appVersion?: string | null
  },
  strings: QuickFeedbackStrings,
): Promise<void> {
  const id = toast.loading(strings.sending)
  const { issueType, description, email, images, ...context } = report
  const body = {
    reportId: createFeedbackReportId(),
    email,
    issueType,
    severity: "medium",
    description,
    steps: "",
    source: "quick",
    ...(images.length > 0 && { images }),
    systemInfo: feedbackSystemInfo({ ...context, launchSource: await detectLaunchSource() }),
  }
  // Both actions keep the toast open (preventDefault): the retry has already
  // turned it into the loading toast, and a copied id stays on screen.
  const submit = async () => {
    toast.loading(strings.sending, { id, action: undefined })
    const result = await post(body)
    if (result.ok) {
      toast.success(strings.successTitle, {
        id,
        description: strings.reportId.replaceAll("{id}", result.reportId),
        duration: 12_000,
        action: { label: strings.copyId, onClick: (event) => {
          event.preventDefault()
          void navigator.clipboard?.writeText(result.reportId).catch(() => undefined)
        } },
      })
    } else {
      toast.error(strings.failure(result.status), {
        id,
        duration: Number.POSITIVE_INFINITY,
        action: { label: strings.retry, onClick: (event) => { event.preventDefault(); void submit() } },
      })
    }
  }
  await submit()
}
