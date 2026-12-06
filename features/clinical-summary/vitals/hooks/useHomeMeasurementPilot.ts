"use client"

import { useEffect, useState } from "react"
import { useAuth } from "@/src/application/providers/auth.provider"
import { isHomeMeasurementPilotUser } from '../utils/home-measurement-access'

/**
 * Whether this account is one the home-measurement service lets in. The check
 * is async (hashing); the answer counts only for the account it was made for.
 */
export function useHomeMeasurementPilot(): boolean {
  const { user } = useAuth()
  const [checked, setChecked] = useState<{ user: typeof user; allowed: boolean } | null>(null)
  useEffect(() => {
    let current = true
    void isHomeMeasurementPilotUser(user).then((allowed) => { if (current) setChecked({ user, allowed }) }, () => {})
    return () => { current = false }
  }, [user])
  return checked?.user === user && checked.allowed
}
