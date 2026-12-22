import { prepareSourceDigests } from '@/src/core/services/clinical-source-digest'
import { buildClinicalSourceGraph } from '@/src/core/services/clinical-source-graph'
import { deserialize, serialize } from 'node:v8'

it('uses only the cloned resource, never another import with the same id', () => {
  const entry = Array.from({ length: 110 }, (_, i) => ({
    resource: { resourceType: 'Observation', id: String(i), valueInteger: i },
  }))
  const { rows, digests } = deserialize(serialize({ rows: entry, digests: prepareSourceDigests({ entry }) }))
  expect(digests.size).toBe(entry.length)
  expect(digests.has(rows[0].resource)).toBe(true)
  const capture = { sourceId: 'a', patientScope: 'p', generation: 'v', resources: rows }
  expect(buildClinicalSourceGraph([capture], digests)).toEqual(buildClinicalSourceGraph([capture]))
  rows[0] = { resource: { ...rows[0].resource, valueInteger: 909 } }
  expect(buildClinicalSourceGraph([capture], digests)).toEqual(buildClinicalSourceGraph([capture]))
  expect(prepareSourceDigests({ entry: entry.slice(0, 3) })).toBeUndefined()
})
