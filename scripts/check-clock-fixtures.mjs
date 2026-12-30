#!/usr/bin/env node
// Catch unit tests that depend on the real clock:
//  - fixed calendar fixtures combined with a wall-clock window
//  - calculateAge / "birthday tomorrow" cases built from `new Date()`
// Those suites pass on the day they are written and fail months later, or on
// a calendar boundary such as Dec 31 → Jan 1 or Feb 28 → Feb 29.
//
//   node scripts/check-clock-fixtures.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

const ISO_DATE = /['"`]20\d{2}-\d{2}-\d{2}/
const PINNED = /setSystemTime\s*\(/
const INJECTED_NOW = new RegExp([
  String.raw`\bnowMs\b`,
  String.raw`\bnow:\s*(?:NOW|now|Date\.parse|new Date|Date\.now)`,
  String.raw`makeTimeRangeTest\([^)]*,[^)]*,`,
  String.raw`isWithinTimeRange\([^)]*,[^)]*,`,
  String.raw`calculateAge\([^)]+,\s*`,
  String.raw`filter(?:Encounter|Medication|Procedure)Records\([^)]*,[^)]*,[^)]*,`,
  String.raw`scope(?:ClinicalData|VariantNotice)ForAi\([^)]*,[^)]*,[^)]*,[^)]*,`,
  String.raw`buildClinicalContextCoverageSection\([^)]*,[^)]*,[^)]*,[^)]*,`,
  String.raw`get(?:Count|ContextSection)\([\s\S]{0,200}Date\.parse\(`,
  String.raw`clinicalNowMs:\s*\(`,
  String.raw`useNow:\s*\(\)\s*=>`,
].join('|'))
const APPLIES_BOUNDED_WINDOW = new RegExp([
  String.raw`isWithinTimeRange\s*\(`,
  String.raw`makeTimeRangeTest\s*\(`,
  String.raw`filter(?:Encounter|Medication|Procedure)Records\s*\(`,
  String.raw`(?:labReport|imagingReport|medication|encounter|vitalSigns|observation|immunization|procedure|problemList)TimeRange:\s*['"](?:24h|3d|1w|1m|3m|6m|1y|3y|5y|sinceLastVisit)['"][\s\S]{0,240}(?:scope(?:ClinicalData|VariantNotice)ForAi|get(?:Count|ContextSection)|useClinical(?:Context|AiInput)|GenerateClinicalContextUseCase)`,
  String.raw`(?:scope(?:ClinicalData|VariantNotice)ForAi|get(?:Count|ContextSection)|useClinical(?:Context|AiInput)|GenerateClinicalContextUseCase)[\s\S]{0,240}(?:labReport|imagingReport|medication|encounter|vitalSigns|observation|immunization|procedure|problemList)TimeRange:\s*['"](?:24h|3d|1w|1m|3m|6m|1y|3y|5y|sinceLastVisit)['"]`,
].join('|'))
const AGE_ON_REAL_CLOCK = /calculateAge\s*\(/
const RELATIVE_CALENDAR = /(?:setDate\([^)]*\+\s*1\)|birthday tomorrow|tomorrow\.getMonth|getFullYear\(\)\s*-\s*\d+)/

function walk(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.claude') continue
      walk(path, files)
      continue
    }
    if (/\.test\.(ts|tsx)$/.test(entry.name)) files.push(path)
  }
  return files
}

function clockControlled(text) {
  return PINNED.test(text) || INJECTED_NOW.test(text)
}

export function findClockFixtureViolations(rootDir) {
  const testsRoot = join(rootDir, '__tests__')
  try {
    if (!statSync(testsRoot).isDirectory()) return []
  } catch {
    return []
  }
  const hits = []
  for (const file of walk(testsRoot)) {
    const text = readFileSync(file, 'utf8')
    const reasons = []
    if (ISO_DATE.test(text) && APPLIES_BOUNDED_WINDOW.test(text) && !clockControlled(text)) {
      reasons.push('fixed dates with a wall-clock window')
    }
    if (AGE_ON_REAL_CLOCK.test(text) && /new Date\(\)/.test(text) && !clockControlled(text)) {
      reasons.push('calculateAge against the real clock')
    }
    if (RELATIVE_CALENDAR.test(text) && /new Date\(\)/.test(text) && AGE_ON_REAL_CLOCK.test(text) && !clockControlled(text)) {
      reasons.push('relative calendar boundary on the real clock')
    }
    if (reasons.length) hits.push(`${relative(rootDir, file)} (${reasons.join('; ')})`)
  }
  return hits.sort()
}

export function assertNoClockFixtureViolations(rootDir) {
  const hits = findClockFixtureViolations(rootDir)
  if (hits.length === 0) return
  throw new Error(
    'Tests depend on the real clock without pinning it or injecting now:\n  '
    + hits.join('\n  ')
    + '\nPin with jest.setSystemTime, or pass now/nowMs into the time-dependent API.',
  )
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    assertNoClockFixtureViolations(process.cwd())
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
