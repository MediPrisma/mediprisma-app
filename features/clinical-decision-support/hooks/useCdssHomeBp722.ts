"use client"

import { useEffect, useState } from "react"
import type { FhirCdssHomeBp722 } from '@voho0000/personalized-care-fhir'
import type { PatientEntity } from '@/src/core/entities/patient.entity'
import { useHomeMeasurementPilot } from '@/features/clinical-summary/vitals/hooks/useHomeMeasurementPilot'
import { homeLookupQuery, type HomeLookupQuery } from '@/features/clinical-summary/vitals/utils/home-measurement-link'
import { currentIdToken } from '@/features/clinical-summary/vitals/utils/home-measurement-readings'
import { fetchCdssHomeBp722 } from '../utils/home-bp-722'

/**
 * The patient's home 722 for the decision rules, for the accounts the
 * home-measurement service lets in. Asked once per patient; the answer counts
 * only for the query it was asked with (a name first, then the 病歷號 once the
 * hospital's records arrive), so it never follows one patient into the next.
 */
export function useCdssHomeBp722(patient: PatientEntity | null | undefined): FhirCdssHomeBp722 | undefined {
  const pilot = useHomeMeasurementPilot()
  const pageUrl = typeof window === 'undefined' ? '' : window.location.href
  const query = pilot ? homeLookupQuery(patient ?? null, pageUrl) : null
  const key = query ? JSON.stringify(query) : null
  const [answer, setAnswer] = useState<{ key: string; home: FhirCdssHomeBp722 | null } | null>(null)
  useEffect(() => {
    if (!key) return
    let current = true
    void fetchCdssHomeBp722(JSON.parse(key) as HomeLookupQuery, currentIdToken).then((home) => { if (current) setAnswer({ key, home }) })
    return () => { current = false }
  }, [key])
  return answer?.key === key ? answer.home ?? undefined : undefined
}
