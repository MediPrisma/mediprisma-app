// The 回報 screenshot (#645): the page as it is, redrawn in the page itself
// (html2canvas-pro, bundled — no permission prompt, no extension, no screen
// share, nothing fetched from another host). Name, ID, birth date and chart
// number are blacked out first: elements marked `data-report-mask`, plus any
// text that holds this patient's name / identifiers / birth date or looks like
// an ID or a 7+ digit number. Dates and lab values stay.
import type { PatientEntity } from "@/src/core/entities/patient.entity"
import { findDescriptionIdentifiers } from "@/features/lab-data-report/utils/identifier-scan"

export interface ScreenshotImage {
  contentType: "image/jpeg"
  /** Base64, no `data:` prefix. */
  data: string
}

export type ReportScreenshot =
  | { status: "capturing" }
  | { status: "ready"; image: ScreenshotImage; url: string }
  | { status: "failed"; reason: string }
  | { status: "removed" }

export const MAX_SCREENSHOT_BYTES = 1_048_576
const MASKED_KINDS = new Set(["national-id", "masked-id", "long-number"])
const PAD = 2

/** Strings that identify this patient wherever they appear on the page. */
export function patientSecrets(patient: PatientEntity | null): string[] {
  if (!patient) return []
  const names = (patient.name ?? []).flatMap((name) => [
    name.text,
    [name.family, ...(name.given ?? [])].filter(Boolean).join(""),
    [...(name.given ?? []), name.family].filter(Boolean).join(" "),
  ])
  const ids = (patient.identifier ?? []).map((identifier) => identifier.value)
  const birth = patient.birthDate ? [patient.birthDate, patient.birthDate.replaceAll("-", "/")] : []
  return [...new Set([...names, ...ids, ...birth])].filter((value): value is string => !!value && value.trim().length >= 2)
}

/** Viewport rectangles to black out. */
export function maskRects(secrets: readonly string[], root: ParentNode = document): DOMRect[] {
  const rects = Array.from(root.querySelectorAll("[data-report-mask]"), (element) => element.getBoundingClientRect())
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? ""
    if (!text.trim()) continue
    const hit = secrets.some((secret) => text.includes(secret))
      || findDescriptionIdentifiers(text).some((kind) => MASKED_KINDS.has(kind))
    if (!hit) continue
    if (!node.parentElement?.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true })) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    rects.push(...Array.from(range.getClientRects()))
  }
  return rects.filter((rect) => rect.width > 0 && rect.height > 0
    && rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth)
}

const toJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality))

const blobToBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "")
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
})

/** JPEG ≤ 1 MB: lower quality, then resolution; null if it never fits. */
export async function encodeScreenshot(source: HTMLCanvasElement): Promise<Blob | null> {
  for (const scale of [1, 0.75, 0.5]) {
    const canvas = scale === 1 ? source : document.createElement("canvas")
    if (canvas !== source) {
      canvas.width = Math.round(source.width * scale)
      canvas.height = Math.round(source.height * scale)
      canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height)
    }
    for (const quality of [0.85, 0.7, 0.55]) {
      const blob = await toJpeg(canvas, quality)
      if (blob && blob.size <= MAX_SCREENSHOT_BYTES) return blob
    }
  }
  return null
}

/** Takes the screenshot. `onCloned` runs once the page has been copied (or
 *  the attempt failed), so the panel opens without appearing in the shot. */
export async function captureReportScreenshot(
  secrets: readonly string[],
  onCloned: () => void,
): Promise<ReportScreenshot> {
  let cloned = false
  const release = () => { if (!cloned) { cloned = true; onCloned() } }
  try {
    const rects = maskRects(secrets)
    const { default: html2canvas } = await import("html2canvas-pro")
    const scale = Math.min(window.devicePixelRatio || 1, 2)
    const rendering = html2canvas(document.body, {
      x: window.scrollX,
      y: window.scrollY,
      width: window.innerWidth,
      height: window.innerHeight,
      scale,
      logging: false,
      // The marked fields' text is also dropped from the copy, so nothing
      // shows even if a black box below lands a few pixels off.
      onclone: (copy) => copy.querySelectorAll<HTMLElement>("[data-report-mask]").forEach((element) => {
        element.style.setProperty("color", "transparent", "important")
      }),
    })
    release() // html2canvas copies the page before its first await
    const canvas = await rendering
    const context = canvas.getContext("2d")
    if (!context) throw new Error("no-canvas")
    context.setTransform(scale, 0, 0, scale, 0, 0) // CSS pixels, whatever html2canvas left set
    context.fillStyle = "#000"
    for (const rect of rects) context.fillRect(rect.left - PAD, rect.top - PAD, rect.width + PAD * 2, rect.height + PAD * 2)
    const blob = await encodeScreenshot(canvas)
    if (!blob) return { status: "failed", reason: "too-large" }
    return { status: "ready", image: { contentType: "image/jpeg", data: await blobToBase64(blob) }, url: URL.createObjectURL(blob) }
  } catch (error) {
    release()
    return { status: "failed", reason: error instanceof Error && error.message ? error.message.slice(0, 80) : "unknown" }
  }
}
