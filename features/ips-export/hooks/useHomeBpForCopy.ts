"use client"

import { useMemo } from 'react'
import { usePatient } from '@/src/application/hooks/patient/use-patient-query.hook'
import { useHomeMeasurementPilot } from '@/features/clinical-summary/vitals/hooks/useHomeMeasurementPilot'
import { useHomeReadings } from '@/features/clinical-summary/vitals/hooks/useHomeReadings'
import { homeLookupQuery } from '@/features/clinical-summary/vitals/utils/home-measurement-link'
import type { EmrHomeBpInput } from '../utils/emr-custom-format'

/**
 * 居家血壓 722 for 我的格式, for the accounts the home-measurement service lets
 * in. Asked only when `wanted`: a format uses it, or the editor is open.
 */
export function useHomeBpForCopy(wanted: boolean): { offered: boolean; homeBp: EmrHomeBpInput } {
  const offered = useHomeMeasurementPilot()
  const { patient } = usePatient()
  const pageUrl = typeof window === 'undefined' ? '' : window.location.href
  const { isLoading, readings, bp } = useHomeReadings(offered && wanted ? homeLookupQuery(patient, pageUrl) : null)
  const homeBp = useMemo<EmrHomeBpInput>(() => {
    if (isLoading) return { state: 'loading' }
    if (bp) return { state: 'ready', bp }
    return { state: readings === 'unknown' ? 'unavailable' : 'none' }
  }, [isLoading, readings, bp])
  return { offered, homeBp }
}
