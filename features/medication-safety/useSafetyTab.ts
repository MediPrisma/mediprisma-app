'use client'

import { useMemo } from 'react'
import { usePatient } from '@/src/application/hooks/patient/use-patient-query.hook'
import { useAssistantSafetyItems, type AssistantSafetyItem } from '@/src/application/stores/assistant-safety.store'
import { useMedicationSafetyTab, type MedicationSafetyTab } from './useMedicationSafetyTab'

export interface SafetyTab {
  /** The hospital drug-interaction check: its own section and its own count. */
  ddi: MedicationSafetyTab
  /** The clinic assistant's AI reminders for this patient: likewise. */
  reminders: readonly AssistantSafetyItem[]
  highReminders: number
  /** Either source has something to say, so neither waits on the other. */
  visible: boolean
}

/**
 * 安全 holds two finished checks (owner 2026-12-22): the clinic assistant's AI
 * reminders and the hospital interaction service. They are listed and counted
 * apart, since one is a model's reading and the other a pharmacy database.
 */
export function useSafetyTab(): SafetyTab {
  const ddi = useMedicationSafetyTab()
  const { patient } = usePatient()
  const reminders = useAssistantSafetyItems(patient?.id)
  return useMemo(() => ({
    ddi,
    reminders,
    highReminders: reminders.filter(item => item.severity === 'high').length,
    visible: ddi.visible || reminders.length > 0,
  }), [ddi, reminders])
}
