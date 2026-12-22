/**
 * The 門診 AI 助理's AI reminders travel inside the patient's FHIR Bundle as `DetectedIssue`s, with
 * the `Device` that wrote them, both tagged `resource-origin|ai-reminder` (#823). They are the
 * assistant's assertions, not the patient's record: only the AI reminder card reads them, and no
 * clinical list, CDSS input or AI context does.
 */
export const RESOURCE_ORIGIN_SYSTEM = 'https://mediprisma.tw/fhir/CodeSystem/resource-origin'
export const AI_REMINDER_TAG = 'ai-reminder'
/** One entry per reason the assistant could not check a reminder's grounds (shown 依據未核對). */
export const AI_REMINDER_UNCHECKED_URL = 'https://mediprisma.tw/fhir/StructureDefinition/ai-reminder-unchecked'

/** The day of the visit a reminder was prepared for (`valueDate`): a clinic is often prepared the evening before. */
export const AI_REMINDER_VISIT_DATE_URL = 'https://mediprisma.tw/fhir/StructureDefinition/ai-reminder-visit-date'

/** Whether a resource carries the AI reminder tag. */
export function isAiReminderResource(resource: unknown): boolean {
  const tags = (resource as { meta?: { tag?: unknown } } | null)?.meta?.tag
  return Array.isArray(tags) && tags.some((tag) => tag?.system === RESOURCE_ORIGIN_SYSTEM && tag?.code === AI_REMINDER_TAG)
}
