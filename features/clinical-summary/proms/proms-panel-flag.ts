// The PROMs panel is built into /app-hmc only (owner decision 2026-12-10;
// issue #751). next.config.ts sets NEXT_PUBLIC_PROMS_PANEL to 'on' for a
// DEPLOY_BASE_PATH=/app-hmc build and to '' for every other static build, so
// in /app and /app-staging the condition below is the constant false and the
// panel's code is left out of the bundle. scripts/build-mediprisma.mjs fails
// an /app or /app-staging build whose output contains it anyway.
//
// Keep the comparison inline in the ternary: the bundler drops the dead
// import() only when it can see the constant condition right there.
import dynamic from 'next/dynamic'
import type { ComponentType } from 'react'

export const PromsPanel: ComponentType | null = process.env.NEXT_PUBLIC_PROMS_PANEL === 'on'
  ? dynamic(() => import('./PromsCard').then(module => module.PromsCard), { ssr: false })
  : null
