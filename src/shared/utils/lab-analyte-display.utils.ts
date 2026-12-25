import { CANONICAL_KEYS } from '@voho0000/clinical-lab-normalization/canonical'
import {
  getAnalyteDisplayForMode as packageDisplayForMode,
  getAnalyteDisplayParts,
  type AnalyteNameMode,
  type AudienceMode,
  type DisplayLang,
} from '@voho0000/clinical-lab-normalization/display'
import { categorizeObservation, getTestDisplayName } from './lab-categories'
import { isParaproteinTextKey, neutralParaproteinDisplay, paraproteinDisplay } from './paraprotein-analytes'
import {
  DIFFERENTIAL_COUNT_LABELS,
  freeTotalOfKey,
  getLabCompatibilityCanonicalDisplay,
  getLabPivotTestIdentity,
  specimenOfKey,
  urineStripDisplay,
  type LabRow,
} from './lab-pivot.utils'

type DisplayRow = Pick<LabRow, 'testKey' | 'displayName' | 'displaySource'>
  & Partial<Pick<LabRow, 'originalHintKind' | 'unit'>>

const SPECIMEN_HINT: Record<string, { zh: string; en: string }> = {
  urine: { zh: '尿', en: 'Urine' },
  csf: { zh: 'CSF', en: 'CSF' },
  serum: { zh: '血清', en: 'Serum' },
}
const FREE_TOTAL_HINT: Record<string, { zh: string; en: string }> = {
  free: { zh: '游離', en: 'free' },
  total: { zh: '總', en: 'total' },
}

/** The short hint an original-mode column that shares its source label
 *  with another column of the table carries (see assignOriginalHints). */
function originalHint(row: DisplayRow, audience: AudienceMode, language: DisplayLang): string | undefined {
  const zh = language === 'zh-TW'
  switch (row.originalHintKind) {
    case 'specimen': {
      const hint = SPECIMEN_HINT[specimenOfKey(row.testKey) ?? '']
      return hint && (zh ? hint.zh : hint.en)
    }
    case 'unit':
      return row.unit === '%' ? '%' : '#'
    case 'freeTotal': {
      const hint = FREE_TOTAL_HINT[freeTotalOfKey(row.testKey) ?? '']
      return hint && (zh ? hint.zh : hint.en)
    }
    case 'standard':
      return getLabRowDisplayParts(row, audience, language, 'standardized').name
    default:
      return undefined
  }
}

/** Shared label contract for cumulative headers, report results and search.
 * Identity (including glucose subtype and local magnesium compatibility) comes
 * from the pivot resolver; unknown analytes retain the full source name and
 * the package's language-aware fallback, without stripping qualifiers.
 */
export function getLabRowDisplayParts(
  row: DisplayRow,
  audience: AudienceMode,
  language: DisplayLang,
  mode: AnalyteNameMode = 'standardized',
): { name: string; abbr: string | null } {
  if (mode === 'original') {
    // The source label; a hint only where another column shares it.
    const hint = originalHint(row, audience, language)
    return { name: hint ? `${row.displayName} (${hint})` : row.displayName, abbr: null }
  }
  const paraprotein = paraproteinDisplay(row.testKey, language === 'zh-TW' ? 'zh-TW' : 'en')
  if (paraprotein) return { name: paraprotein, abbr: null }
  // A neutral κ/λ column is named after its source; a urine or CSF one says so.
  const neutral = neutralParaproteinDisplay(row.testKey, row.displayName, language === 'zh-TW' ? 'zh-TW' : 'en')
  if (neutral) return { name: neutral, abbr: null }
  if (row.testKey === 'WBC-SED') {
    return { name: language === 'zh-TW' ? '尿沉渣 WBC' : 'WBC (sediment)', abbr: null }
  }
  if (row.testKey === 'RBC-SED') {
    return { name: language === 'zh-TW' ? '尿沉渣 RBC' : 'RBC (sediment)', abbr: null }
  }
  if (row.testKey === 'LP(A)-MOLAR' && 'unit' in row && !row.unit) {
    return { name: language === 'zh-TW' ? 'Lp(a) (莫耳濃度，未附單位)' : 'Lp(a) (molar, unit missing)', abbr: null }
  }
  if (row.testKey === 'LP(A)-UNKNOWN' && 'unit' in row && !row.unit) {
    return { name: language === 'zh-TW' ? 'Lp(a) (未附單位)' : 'Lp(a) (unit missing)', abbr: null }
  }
  if (row.testKey === 'ACR-UNITLESS') {
    return { name: language === 'zh-TW' ? 'ACR (未附單位)' : 'ACR (unit missing)', abbr: null }
  }
  const strip = urineStripDisplay(row.testKey, language === 'zh-TW' ? 'zh-TW' : 'en')
  if (strip) return { name: strip, abbr: null }
  // Patients read the count's full name, as they do for the shared ANC column.
  const count = audience === 'patient' ? DIFFERENTIAL_COUNT_LABELS[row.testKey] : undefined
  if (count) return { name: language === 'zh-TW' ? count.zh : count.en, abbr: language === 'zh-TW' ? count.short : null }
  const compatibilityDisplay = getLabCompatibilityCanonicalDisplay(row.testKey)
  if (compatibilityDisplay) return { name: compatibilityDisplay, abbr: null }
  if (CANONICAL_KEYS.has(row.testKey)) {
    return getAnalyteDisplayParts(row.testKey, audience, language)
  }
  return {
    name: row.displaySource
      ? packageDisplayForMode(row.displaySource, audience, language, mode)
      : row.displayName,
    abbr: null,
  }
}

export function getAnalyteDisplayForMode(
  observation: any,
  audience: AudienceMode,
  language: DisplayLang,
  mode: AnalyteNameMode = 'standardized',
): string {
  const category = categorizeObservation(observation)
  // Non-laboratory observations (e.g. blood pressure) keep their own display.
  if (!category || mode === 'original') {
    return packageDisplayForMode(observation, audience, language, mode)
  }
  const identity = getLabPivotTestIdentity(observation, category.id, mode)
  // An IEP / IFE report column ("Serum IFE/IEP") gathers a report and its
  // lanes; one observation shown on its own keeps its own name (IgG, Kappa …)
  // so the lanes stay distinguishable outside the cumulative table.
  if (isParaproteinTextKey(identity.testKey)) return getTestDisplayName(observation)
  const { name, abbr } = getLabRowDisplayParts(
    { ...identity, displaySource: observation }, audience, language, mode,
  )
  return abbr ? `${name} (${abbr})` : name
}
