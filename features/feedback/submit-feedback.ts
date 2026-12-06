// The 問題回報 request pieces shared by the settings dialog (FeedbackDialog)
// and the header's 回報 panel: the report id, the system info and the
// endpoint. Same request either way.
import { detectSite } from "@/src/application/telemetry/launch-context"

export const FEEDBACK_TIMEOUT_MS = 30_000

export const feedbackUrl = () => process.env.NEXT_PUBLIC_FEEDBACK_URL || "/api/feedback"

export function createFeedbackReportId(): string {
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "")
  const random = globalThis.crypto?.randomUUID?.()
    .replaceAll("-", "")
    .slice(0, 8)
    .toUpperCase() ?? Math.random().toString(36).slice(2, 10).toUpperCase()
  return `FB-${date}-${random}`
}

function safeOrigin(value: string | null | undefined): string {
  if (!value) return "not-connected"
  try {
    return new URL(value).origin
  } catch {
    return "not-connected"
  }
}

export function feedbackSystemInfo(context: { fhirServerUrl?: string | null; appVersion?: string | null; launchSource: string }) {
  const selectedViews = Array.from(
    document.querySelectorAll<HTMLElement>('[role="tab"][aria-selected="true"]'),
  ).map((element) => element.textContent?.trim()).filter(Boolean).join(" > ")
  return {
    timestamp: new Date().toISOString(),
    userAgent: navigator.userAgent,
    screenResolution: `${window.screen.width}x${window.screen.height}`,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    devicePixelRatio: String(window.devicePixelRatio),
    rootFontSize: getComputedStyle(document.documentElement).fontSize,
    theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "unknown",
    language: navigator.language,
    currentPath: window.location.pathname,
    currentView: selectedViews || "unknown",
    fhirServerOrigin: safeOrigin(context.fhirServerUrl),
    appVersion: context.appVersion || "unknown",
    launchSource: context.launchSource,
    site: detectSite(),
  }
}

