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
  /** `masked: false`: the masking step did not finish, so the picture may
   *  show the patient's name or IDs. It may go to the hospital's own Gateway
   *  only, never to the team or by e-mail. */
  | { status: "ready"; image: ScreenshotImage; url: string; masked: boolean }
  | { status: "failed"; reason: string }
  | { status: "off" }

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

// Images whose pixels cannot be checked (a scanned report may carry a name):
// inside a clinical-content container marked `data-report-mask-media`, every
// one is blacked out whole. App icons and charts sit outside such containers.
const MEDIA = "img, picture, canvas, svg, video, iframe, object, embed"

/** Rectangles to black out, in `doc`'s viewport (the copy being drawn). Only
 *  an element the browser says is hidden is skipped. */
export function maskRects(secrets: readonly string[], doc: Document = document): DOMRect[] {
  const view = doc.defaultView ?? window
  const shown = (element: Element | null | undefined) =>
    !!element && (typeof element.checkVisibility !== "function" || element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
  const identifies = (text: string) => !!text.trim() && (secrets.some((secret) => text.includes(secret))
    || findDescriptionIdentifiers(text).some((kind) => MASKED_KINDS.has(kind)))
  const boxes = (elements: Iterable<Element>) => Array.from(elements, (element) => element.getBoundingClientRect())

  const media = Array.from(doc.querySelectorAll("[data-report-mask-media]")).flatMap((container) => [
    ...(container.matches(MEDIA) ? [container] : []),
    ...Array.from(container.querySelectorAll(MEDIA)),
    ...Array.from(container.querySelectorAll("*")).filter((element) => view.getComputedStyle(element).backgroundImage.includes("url(")),
  ])
  const fields = Array.from(doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select"))
    .filter((field) => identifies(field instanceof view.HTMLSelectElement ? field.selectedOptions[0]?.text ?? "" : field.value))
  const rects = [...boxes(doc.querySelectorAll("[data-report-mask]")), ...boxes(media), ...boxes(fields)]

  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!identifies(node.textContent ?? "") || !shown(node.parentElement)) continue
    const range = doc.createRange()
    range.selectNodeContents(node)
    rects.push(...Array.from(range.getClientRects()))
  }
  return rects.filter((rect) => rect.width > 0 && rect.height > 0
    && rect.bottom > 0 && rect.right > 0 && rect.top < view.innerHeight && rect.left < view.innerWidth)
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

/** Loads the renderer ahead of a click (hover / focus); never required. */
export const preloadScreenshot = () => { void import("html2canvas-pro").catch(() => undefined) }

// The 回報 panel (`data-report-exclude`) and the dialog backdrop are not copied.
const EXCLUDED = '[data-report-exclude], [data-slot="dialog-overlay"]'

/** A closed <details> shows its summary only, but html2canvas draws the folded
 *  content too, over the rows below it. The browser reports that content as
 *  hidden, so `maskRects` would skip an ID in it: take it out of the copy. */
function dropFoldedContent(copy: Document) {
  copy.querySelectorAll("details:not([open])").forEach((details) => {
    const summary = Array.from(details.children).find((child) => child.tagName === "SUMMARY")
    Array.from(details.childNodes).forEach((node) => { if (node !== summary) node.remove() })
  })
}

/** Takes the screenshot of the page behind the open 回報 panel (the panel and
 *  its backdrop are not copied). What to black out is found in the copy
 *  itself, so the boxes match what is drawn; if that step did not finish, the
 *  image comes back with `masked: false`. */
export async function captureReportScreenshot(secrets: readonly string[]): Promise<ReportScreenshot> {
  try {
    const { default: html2canvas } = await import("html2canvas-pro")
    const scale = Math.min(window.devicePixelRatio || 1, 2)
    const x = window.scrollX
    const y = window.scrollY
    const masked: { rects?: DOMRect[] } = {}
    const canvas = await html2canvas(document.body, {
      x, y, width: window.innerWidth, height: window.innerHeight, scale, logging: false,
      ignoreElements: (element) => element.matches(EXCLUDED),
      onclone: (copy) => {
        dropFoldedContent(copy)
        // The clone may use the 220px placeholder for every stacked panel,
        // pushing the visible lab table out of the screenshot. Measure the
        // rendered rows before computing masks, without touching the live DOM.
        copy.querySelectorAll<HTMLElement>('[data-cumulative-section]').forEach((section) => {
          section.style.contentVisibility = 'visible'
        })
        // The marked fields' text is dropped from the copy as well.
        copy.querySelectorAll<HTMLElement>("[data-report-mask]").forEach((element) => {
          element.style.setProperty("color", "transparent", "important")
        })
        const view = copy.defaultView ?? window
        const dx = view.scrollX - x
        const dy = view.scrollY - y
        try {
          masked.rects = maskRects(secrets, copy).map((rect) => new DOMRect(rect.left + dx, rect.top + dy, rect.width, rect.height))
        } catch {
          // Left unset: the picture is kept, marked as not masked.
        }
      },
    })
    const context = canvas.getContext("2d")
    const masks = masked.rects
    if (context && masks) {
      context.setTransform(scale, 0, 0, scale, 0, 0) // CSS pixels, whatever html2canvas left set
      context.fillStyle = "#000"
      for (const rect of masks) context.fillRect(rect.left - PAD, rect.top - PAD, rect.width + PAD * 2, rect.height + PAD * 2)
    }
    const blob = await encodeScreenshot(canvas)
    if (!blob) return { status: "failed", reason: "too-large" }
    const image: ScreenshotImage = { contentType: "image/jpeg", data: await blobToBase64(blob) }
    return { status: "ready", image, url: URL.createObjectURL(blob), masked: !!context && !!masks }
  } catch (error) {
    return { status: "failed", reason: error instanceof Error && error.message ? error.message.slice(0, 80) : "unknown" }
  }
}
