/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The site deploy key can rewrite mediprisma.tw. A dependency's install or
// build script runs arbitrary code, so the key must not be on disk while
// `npm ci` or the build runs.
const workflows = [
  '.github/workflows/sync-mediprisma-app.yml',
  '.github/workflows/sync-mediprisma-app-staging.yml',
]

interface Step { name: string; body: string }

function steps(file: string): Step[] {
  const text = readFileSync(join(process.cwd(), file), 'utf8')
  return text.split(/^      - name: /m).slice(1).map((chunk) => {
    const [name, ...rest] = chunk.split(/\r?\n/)
    return { name: name.trim(), body: rest.join('\n') }
  })
}

describe.each(workflows)('%s', (file) => {
  it('leaves the site deploy key on disk only after install and build', () => {
    const all = steps(file)
    const lastCodeStep = all.reduce(
      (last, step, index) => (/^\s+run: npm (ci|run build)/m.test(step.body) ? index : last),
      -1,
    )
    expect(lastCodeStep).toBeGreaterThanOrEqual(0)

    const early = all
      .slice(0, lastCodeStep + 1)
      .filter((step) => step.body.includes('MEDIPRISMA_SITE_DEPLOY_KEY')
        && !/^\s+persist-credentials: false\s*$/m.test(step.body))
      .map((step) => step.name)

    // Fix: add `persist-credentials: false` to a checkout that only reads the
    // site, or move the publishing checkout below the build step.
    expect(early).toEqual([])
  })
})
