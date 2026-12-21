import type { ImportBundleOptions } from '../hooks/useImportBundle'
import { useAssistantSafetyStore } from '@/src/application/stores/assistant-safety.store'
import { embeddedSafetyItems } from './embedded-safety-items'

/**
 * The 門診 AI 助理's AI reminders, carried with a record opened in a standalone 醫析 (#823): the
 * extension that hands the record over (雲端懷爾抓抓's 院內 stage, 「在醫析開啟」) sets them, as a JSON
 * string, on the same hidden input. Read once and removed, like the progressive request.
 */
export const SAFETY_ITEMS_ATTRIBUTE = 'data-medcloud-safety-items'

/** Takes the reminders off the input: undefined when it carries none. */
export function takeSafetyItems(input: HTMLInputElement): string | undefined {
  const raw = input.getAttribute(SAFETY_ITEMS_ATTRIBUTE)
  input.removeAttribute(SAFETY_ITEMS_ATTRIBUTE)
  return raw ?? undefined
}

type Importer = (file: File, options?: ImportBundleOptions) => Promise<void>

let latestHandoff = 0

/**
 * Runs one hand-off's import and then keeps its reminders, checked the same way as the framed
 * assistant's (same one patient as the record now loaded). They are written only after the import
 * has committed, because a committed import clears the reminders of the record before it. A hand-off
 * that does not commit, or that a later one overtook, keeps none.
 */
export async function importWithSafetyItems(raw: string | undefined, file: File,
  run: (importer: Importer) => Promise<void>,
  importFile: Importer, loadedPatientIds: () => Promise<string[]>): Promise<void> {
  if (raw === undefined) return run(importFile)
  const handoff = ++latestHandoff
  // Reminders sent with this record replace any earlier ones, also where they cannot be shown.
  useAssistantSafetyStore.getState().clear()
  let committed = false
  await run(async (picked, options) => {
    await importFile(picked, options)
    committed = true
  })
  if (!committed || handoff !== latestHandoff) return
  let items: unknown
  try {
    items = JSON.parse(raw)
  } catch {
    return
  }
  const safety = embeddedSafetyItems(items, await file.text(), await loadedPatientIds().catch(() => []))
  if (safety && handoff === latestHandoff) useAssistantSafetyStore.getState().set(safety.patientId, safety.items)
}
