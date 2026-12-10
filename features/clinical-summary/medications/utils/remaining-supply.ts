import type {
  MedicationEntity,
  MedicationRemainingSummaryEntity,
} from '@/src/core/entities/clinical-data.entity'
import type { ResourceNavTarget } from '@/src/application/stores/resource-navigation.store'
import { MEDCLOUD_SINGLE_PRESCRIPTION_REMAINING_DAYS_URL } from '@/src/shared/constants/medcloud.constants'

// Prescriptions apart from NHI remaining-supply records: moved to
// @mediprisma/clinical-data, shared with the outpatient assistant.
export {
  medicationSourceModule,
  isLegacyRemainingSupplyMedication,
  partitionMedicationRecords,
} from '@mediprisma/clinical-data'

export function singlePrescriptionRemainingDays(
  medication: MedicationEntity,
): number | undefined {
  const value = medication.extension?.find(
    (extension) => extension.url === MEDCLOUD_SINGLE_PRESCRIPTION_REMAINING_DAYS_URL,
  )?.valueQuantity?.value

  return typeof value === 'number'
    && Number.isFinite(value)
    && value >= 0
    && Number.isInteger(value)
    ? value
    : undefined
}

function localDayKey(value: string | number): string | undefined {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

export function isSnapshotFromToday(
  capturedAt: string | undefined,
  nowMs: number,
): boolean {
  if (!capturedAt) return false
  return localDayKey(capturedAt) === localDayKey(nowMs)
}

export function relatedMedicationNavigationTarget(
  summary: MedicationRemainingSummaryEntity,
  reference: string,
): ResourceNavTarget | undefined {
  const resourceId = reference.split('/').filter(Boolean).at(-1)
  if (!resourceId) return undefined

  return {
    resourceType: 'MedicationRequest',
    resourceId,
    display: summary.groupName || summary.atc5Name,
    date: summary.sourceMedicationDate,
    expandMedicationHistory: true,
  }
}

export function resolveSinglePrescriptionRemainingDisplay(
  medication: MedicationEntity,
  appEstimatedDays: number | undefined,
  nowMs: number,
) {
  const sourceDays = singlePrescriptionRemainingDays(medication)
  const capturedAt = medication._sourceCapturedAt
  const isCurrent = sourceDays !== undefined
    && isSnapshotFromToday(capturedAt, nowMs)

  return {
    sourceDays,
    capturedAt,
    isCurrent,
    displayDays: isCurrent ? sourceDays : appEstimatedDays,
    displaySource: isCurrent ? 'cloud-single' as const : 'app-estimate' as const,
  }
}
