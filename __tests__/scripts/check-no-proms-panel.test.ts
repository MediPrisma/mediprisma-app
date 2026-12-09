import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PromsPanel } from '@/features/clinical-summary/proms/proms-panel-flag'

// The PROMs panel is for /app-hmc only (issue #751).
describe('PROMs panel stays out of /app', () => {
  it('is not registered unless the build turns it on', () => {
    expect(process.env.NEXT_PUBLIC_PROMS_PANEL).not.toBe('on')
    expect(PromsPanel).toBeNull()
  })

  it('the /app build check fails on output that contains the panel', async () => {
    const { findPromsPanel, assertNoPromsPanel } = await import('../../scripts/check-no-proms-panel.mjs')
    const out = mkdtempSync(join(tmpdir(), 'proms-out-'))
    mkdirSync(join(out, '_next', 'static', 'chunks'), { recursive: true })
    writeFileSync(join(out, 'index.html'), '<html></html>')
    expect(findPromsPanel(out)).toEqual([])
    expect(() => assertNoPromsPanel(out)).not.toThrow()
    writeFileSync(join(out, '_next', 'static', 'chunks', 'x.js'), 'fetch("/proms/v1/responses/list")')
    expect(() => assertNoPromsPanel(out)).toThrow(/for \/app-hmc only/)
  })
})
