import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

describe('clock-fixture guard', () => {
  it('flags a suite that uses fixed dates and a bounded window on the real clock', async () => {
    const { findClockFixtureViolations, assertNoClockFixtureViolations } = await import('../../scripts/check-clock-fixtures.mjs')
    const root = mkdtempSync(join(tmpdir(), 'clock-fixtures-'))
    mkdirSync(join(root, '__tests__'), { recursive: true })
    writeFileSync(join(root, '__tests__', 'unsafe.test.ts'), `
      const result = scopeClinicalDataForAi(input, selection, { labReportTimeRange: '3m' }, [])
      expect(result.observations[0].effectiveDateTime).toBe('2026-10-01')
    `)
    expect(findClockFixtureViolations(root).some((hit) => hit.includes('unsafe.test.ts'))).toBe(true)
    expect(() => assertNoClockFixtureViolations(root)).toThrow(/real clock/)
  })

  it('flags calculateAge birthday-tomorrow cases built from the real clock', async () => {
    const { findClockFixtureViolations } = await import('../../scripts/check-clock-fixtures.mjs')
    const root = mkdtempSync(join(tmpdir(), 'clock-age-'))
    mkdirSync(join(root, '__tests__'), { recursive: true })
    writeFileSync(join(root, '__tests__', 'age.test.ts'), `
      it('birthday tomorrow', () => {
        const today = new Date()
        const tomorrow = new Date(today)
        tomorrow.setDate(today.getDate() + 1)
        const birthYear = today.getFullYear() - 30
        expect(calculateAge(birthYear + '-01-01')).toBe('29')
      })
    `)
    expect(findClockFixtureViolations(root).some((hit) => hit.includes('age.test.ts'))).toBe(true)
  })

  it('accepts a pinned clock, or an injected now on a leaf date helper', async () => {
    const { findClockFixtureViolations } = await import('../../scripts/check-clock-fixtures.mjs')
    const root = mkdtempSync(join(tmpdir(), 'clock-fixtures-ok-'))
    mkdirSync(join(root, '__tests__'), { recursive: true })
    writeFileSync(join(root, '__tests__', 'pinned.test.ts'), `
      beforeAll(() => { jest.useFakeTimers(); jest.setSystemTime(new Date('2026-10-02')) })
      scopeClinicalDataForAi(input, selection, { labReportTimeRange: '3m' }, [])
    `)
    writeFileSync(join(root, '__tests__', 'injected.test.ts'), `
      isWithinTimeRange('2026-10-01', '3m', Date.parse('2026-10-02'))
      expect('2026-10-01').toBeTruthy()
    `)
    writeFileSync(join(root, '__tests__', 'age-injected.test.ts'), `
      expect(calculateAge('1997-01-01', new Date('2026-12-31T12:00:00'))).toBe('29')
    `)
    expect(findClockFixtureViolations(root)).toEqual([])
  })

  it('flags the original record-variants suite that only mocked useNow', async () => {
    const { findClockFixtureViolations } = await import('../../scripts/check-clock-fixtures.mjs')
    const { execFileSync } = await import('node:child_process')
    const root = mkdtempSync(join(tmpdir(), 'clock-original-'))
    mkdirSync(join(root, '__tests__', 'application', 'hooks', 'ai-generation'), { recursive: true })
    let original: string
    try {
      original = execFileSync(
        'git',
        ['show', '3ba39d62:__tests__/application/hooks/ai-generation/clinical-context-record-variants.test.tsx'],
        { encoding: 'utf8' },
      )
    } catch {
      original = `
        jest.mock('@/src/shared/hooks/use-now.hook', () => ({ useNow: () => Date.parse('2026-10-03') }))
        mockProfile.filters = { ...ALL_DATA_FILTERS, labReportTimeRange: '3m' }
        const { result } = renderHook(() => useClinicalAiInput(32_768, 'insights'))
        expect('2026-10-02').toBeTruthy()
      `
    }
    writeFileSync(
      join(root, '__tests__', 'application', 'hooks', 'ai-generation', 'clinical-context-record-variants.test.tsx'),
      original,
    )
    expect(findClockFixtureViolations(root).some((hit) => hit.includes('clinical-context-record-variants.test.tsx'))).toBe(true)
  })

  it('flags a scoped window whose filter object contains commas and no pinned clock', async () => {
    const { findClockFixtureViolations } = await import('../../scripts/check-clock-fixtures.mjs')
    const root = mkdtempSync(join(tmpdir(), 'clock-comma-'))
    mkdirSync(join(root, '__tests__'), { recursive: true })
    writeFileSync(join(root, '__tests__', 'scope.test.ts'), `
      const input = { observations: [{ effectiveDateTime: '2026-10-01' }] }
      scopeClinicalDataForAi(input, selection, { ...ALL_DATA_FILTERS, labReportTimeRange: '3m' }, [])
    `)
    expect(findClockFixtureViolations(root).some((hit) => hit.includes('scope.test.ts'))).toBe(true)
  })

  it('does not let a useNow mock exempt an uninjected window in the same file', async () => {
    const { findClockFixtureViolations } = await import('../../scripts/check-clock-fixtures.mjs')
    const root = mkdtempSync(join(tmpdir(), 'clock-mixed-'))
    mkdirSync(join(root, '__tests__'), { recursive: true })
    writeFileSync(join(root, '__tests__', 'mixed.test.ts'), `
      jest.mock('@/src/shared/hooks/use-now.hook', () => ({ useNow: () => Date.parse('2026-10-03') }))
      scopeClinicalDataForAi(input, selection, { labReportTimeRange: '3m' }, [], Date.parse('2026-10-02'))
      const { result } = renderHook(() => useClinicalContext('insights'))
      expect('2026-10-01').toBeTruthy()
    `)
    expect(findClockFixtureViolations(root).some((hit) => hit.includes('mixed.test.ts'))).toBe(true)
  })

  it('flags an unpinned birthday-tomorrow case even when the same file injects now elsewhere', async () => {
    const { findClockFixtureViolations } = await import('../../scripts/check-clock-fixtures.mjs')
    const { execFileSync } = await import('node:child_process')
    const root = mkdtempSync(join(tmpdir(), 'clock-age-mixed-'))
    mkdirSync(join(root, '__tests__'), { recursive: true })
    const head = `
      it('injected', () => {
        expect(calculateAge('1997-01-01', new Date('2026-12-31T12:00:00'))).toBe('29')
      })
    `
    let original = ''
    try {
      const base = execFileSync('git', ['show', '3ba39d62:__tests__/shared/utils/date.utils.test.ts'], { encoding: 'utf8' })
      original = base.match(/it\('should handle birthday tomorrow[\s\S]*?\n    \}\)/)?.[0] ?? ''
    } catch {
      original = ''
    }
    if (!original) {
      original = `
        it('should handle birthday tomorrow', () => {
          const today = new Date()
          const tomorrow = new Date(today)
          tomorrow.setDate(today.getDate() + 1)
          expect(calculateAge('1996-01-01')).toBe('29')
        })
      `
    }
    writeFileSync(join(root, '__tests__', 'date.utils.test.ts'), `${head}\n${original}`)
    expect(findClockFixtureViolations(root).some((hit) => hit.includes('date.utils.test.ts'))).toBe(true)
  })

  it('passes on the current unit suite', async () => {
    const { findClockFixtureViolations } = await import('../../scripts/check-clock-fixtures.mjs')
    expect(findClockFixtureViolations(process.cwd())).toEqual([])
  })
})
