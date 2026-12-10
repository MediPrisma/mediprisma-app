#!/usr/bin/env node
// The 病人自填問卷 (PROMs) panel belongs to /app-hmc only (issue #751). An
// /app or /app-staging build must not contain it: fails when any file of the
// static export mentions the PROMs read API or the panel's markup.
//
// Run by scripts/build-mediprisma.mjs after every /app and /app-staging build
// (CI's public-deployment job and the /app sync both use it). Standalone:
//   node scripts/check-no-proms-panel.mjs [out-dir]
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

const MARKERS = ['/proms/v1/', 'data-proms-instrument']

export function findPromsPanel(outDir) {
  const hits = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) { walk(path); continue }
      if (!entry.isFile() || !/\.(js|mjs|html|txt|json)$/.test(entry.name)) continue
      const text = readFileSync(path, 'utf8')
      for (const marker of MARKERS) if (text.includes(marker)) hits.push(`${relative(outDir, path)}: ${marker}`)
    }
  }
  walk(outDir)
  return hits
}

export function assertNoPromsPanel(outDir) {
  const hits = findPromsPanel(outDir)
  if (hits.length > 0) {
    throw new Error(
      'This build contains the PROMs panel, which is for /app-hmc only (issue #751):\n  ' + hits.join('\n  ') +
      '\nKeep the panel behind proms-panel-flag.ts (NEXT_PUBLIC_PROMS_PANEL, set only for DEPLOY_BASE_PATH=/app-hmc in next.config.ts).',
    )
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const outDir = process.argv[2] ?? join(process.cwd(), 'out')
  assertNoPromsPanel(outDir)
  console.log(`• ${outDir}: no PROMs panel`)
}
