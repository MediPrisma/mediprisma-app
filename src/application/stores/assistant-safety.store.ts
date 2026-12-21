import { create } from 'zustand'
import { resetOnBundleChange } from '@/src/shared/utils/reset-on-bundle-change'

/**
 * The 門診 AI 助理's AI reminders handed over with the record it framed this app with (#804,
 * mediprisma-ai-assistant#898). Kept in memory only, with the one patient they were written for:
 * read back only for that patient, and dropped when the record changes (another import, a demo, a
 * clear), so they never show beside another patient's record.
 */
export interface AssistantSafetyRecord {
  resourceType: string
  resourceId: string
  /** What the imported record says, e.g. 「K 6.1 mmol/L」. */
  label: string
  date?: string
}

export interface AssistantSafetyEvidence {
  /** The line the assistant gave, shown when the record has no such resource. */
  text: string
  /** Its FHIR reference, e.g. `Observation/obs-1`. */
  source: string
  /** The same resource in the imported record, when it is there. */
  record?: AssistantSafetyRecord
}

export interface AssistantSafetyItem {
  text: string
  why: string
  severity: 'high' | 'medium' | 'low'
  drugs: readonly string[]
  evidence: readonly AssistantSafetyEvidence[]
  /** The assistant could not check its grounds against the record (shown 依據未核對). */
  unchecked: boolean
}

interface AssistantSafetyState {
  patientId: string | null
  items: readonly AssistantSafetyItem[]
  set: (patientId: string, items: readonly AssistantSafetyItem[]) => void
  clear: () => void
}

const NONE: readonly AssistantSafetyItem[] = []

export const useAssistantSafetyStore = create<AssistantSafetyState>((set) => ({
  patientId: null,
  items: NONE,
  set: (patientId, items) => set({ patientId, items }),
  clear: () => set({ patientId: null, items: NONE }),
}))

// A new record drops them; the same patient's record carried on (院內門診補載) keeps them.
resetOnBundleChange(() => useAssistantSafetyStore.getState().clear(), true)

/** The reminders for this patient; none for any other. */
export function useAssistantSafetyItems(patientId: string | undefined): readonly AssistantSafetyItem[] {
  return useAssistantSafetyStore((state) => (patientId && state.patientId === patientId ? state.items : NONE))
}
