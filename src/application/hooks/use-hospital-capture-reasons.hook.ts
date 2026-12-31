'use client'

import { useSyncExternalStore } from 'react'
import { ownDoctorChanging, readLocalBundleCapture, readLocalBundleOwnDoctor, subscribeLocalBundleCapture, type LocalBundleCapture } from '@/src/infrastructure/fhir/services/local-bundle-capture'

/** What the active Bundle's 北榮 capture says of itself: what is missing and why, and whether 門診助理's stored record was used; null when it says neither. */
export function useHospitalCaptureReasons(): LocalBundleCapture | null {
  return useSyncExternalStore(subscribeLocalBundleCapture, readLocalBundleCapture, () => null)
}

/** The code of the doctor viewing the active Bundle, as 北榮懷爾抓抓 handed it over; null when it sent none. */
export function useOwnDoctorId(): string | null {
  return useSyncExternalStore(subscribeLocalBundleCapture, readLocalBundleOwnDoctor, () => null)
}

/** The record is being replaced by one with a different viewing doctor, and the previous patient is still on screen. */
export function useOwnDoctorChanging(): boolean {
  return useSyncExternalStore(subscribeLocalBundleCapture, ownDoctorChanging, () => false)
}
