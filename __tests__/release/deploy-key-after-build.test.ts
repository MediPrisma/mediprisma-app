/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The site deploy key can rewrite mediprisma.tw. A dependency's install or
// build script runs arbitrary code and can leave a process behind for the rest
// of the job, so the key and dependency code must never share a job (a runner).
// The key is a secret of the `mediprisma-site-publish` environment: a job that
// does not declare that environment cannot read it.
const workflows = [
  '.github/workflows/sync-mediprisma-app.yml',
  '.github/workflows/sync-mediprisma-app-staging.yml',
]

function jobs(file: string): { name: string; body: string }[] {
  const text = readFileSync(join(process.cwd(), file), 'utf8')
  const afterJobs = text.split(/^jobs:\s*$/m)[1] ?? ''
  return afterJobs.split(/^  (?=[A-Za-z_][\w-]*:\s*$)/m).slice(1).map((chunk) => ({
    name: chunk.slice(0, chunk.indexOf(':')),
    body: chunk,
  }))
}

const runsDependencyCode = (body: string) => /^\s+run: (npm|npx|node) /m.test(body)
const canReadDeployKey = (body: string) =>
  body.includes('MEDIPRISMA_SITE_DEPLOY_KEY') || /^\s+environment:\s*mediprisma-site-publish\s*$/m.test(body)

describe.each(workflows)('%s', (file) => {
  const all = jobs(file)

  it('has a job that builds and a job that holds the deploy key', () => {
    expect(all.some((job) => runsDependencyCode(job.body))).toBe(true)
    expect(all.some((job) => canReadDeployKey(job.body))).toBe(true)
  })

  it('never lets one job both run dependency code and read the deploy key', () => {
    const both = all
      .filter((job) => runsDependencyCode(job.body) && canReadDeployKey(job.body))
      .map((job) => job.name)

    // Fix: keep `npm ci` and the build in a job without
    // `environment: mediprisma-site-publish`, upload the result as an artifact,
    // and push from a separate job that only downloads it.
    expect(both).toEqual([])
  })
})
