"use client"

// Clinical "now" for chart-facing date rules: the demo's as-of instant, or the
// shared day clock for a real patient. Callers that already hold a patient id
// can keep using clinicalNowMs directly; this hook is for surfaces that only
// know whether the open chart is the demo.
import { isDemoDataActive } from '@/src/application/hooks/ai-generation/ai-data-source'
import { usePatient } from '@/src/application/hooks/patient/use-patient-query.hook'
import { clinicalNowMs } from '@/src/shared/constants/demo-data.constants'
import { useNow } from '@/src/shared/hooks/use-now.hook'

export function useClinicalNowMs(): number {
  const wallNowMs = useNow()
  const { patient } = usePatient()
  return isDemoDataActive() ? clinicalNowMs(true, patient?.id) : wallNowMs
}
