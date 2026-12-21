import { reconcileClinicalSources } from '../clinical-reconciliation'
import { createClinicalSourceProjectionIds } from '../clinical-source-projection'
import { selectClinicalSourceNodes } from '../clinical-reconciliation'
import type { ClinicalReconciliationResult } from '../clinical-reconciliation'

const scope = { sourceId: 'ehr-source', patientScope: 'patient-1', restBase: 'https://ehr.example/fhir' }

describe('createClinicalSourceProjectionIds', () => {
  it('limits generic IDs to real collisions while preserving retransmission and source-only boundaries', () => {
    const condition = { resourceType: 'Condition', id: 'collision', code: { text: 'One' } }
    const first = { ...scope, generation: 'one', resources: [
      { fullUrl: 'urn:uuid:one', resource: condition },
      { resourceType: 'Patient', id: 'same' }, { resourceType: 'Patient', id: 'same', active: false },
      { resourceType: 'FutureResource', id: 'same' }, { resourceType: 'FutureResource', id: 'same', note: 'Other' },
      { resourceType: 'Condition', id: 'unique' },
    ] }
    const second = { ...scope, generation: 'two', resources: [
      { fullUrl: 'urn:uuid:one', resource: condition },
      { fullUrl: 'urn:uuid:two', resource: { ...condition, code: { text: 'Two' } } },
    ] }
    const source = reconcileClinicalSources([first, second])
    const ids = createClinicalSourceProjectionIds(source)
    const copies = source.graph.nodes.filter(node => node.fullUrl === 'urn:uuid:one')
    expect(ids.get(copies[0].key)).toBe(ids.get(copies[1].key))
    expect(ids.get(copies[0].key)).not.toBe(ids.get(source.graph.nodes.find(node => node.fullUrl === 'urn:uuid:two')!.key))
    expect(ids.size).toBe(3)
    const oneVisible = createClinicalSourceProjectionIds(source, new Set([copies[0].key]))
    expect(oneVisible.size).toBe(0)
  })

  it('keeps row identity while patient and encounter captures progressively resolve administrative references', () => {
    const clinical = { ...scope, generation: 'clinical', resources: [
      { resourceType: 'Observation', id: 'value', subject: { reference: 'Patient/patient-1' }, encounter: { reference: 'Encounter/visit' }, valueInteger: 7 },
      { resourceType: 'DiagnosticReport', id: 'report', subject: { reference: 'Patient/patient-1' }, result: [{ reference: 'Observation/value' }] },
    ] }
    const patient = (version: string) => ({ ...scope, generation: `patient-${version}`, resources: [{ resourceType: 'Patient', id: 'patient-1', meta: { versionId: version } }] })
    const encounter = { ...scope, generation: 'visit', resources: [{ resourceType: 'Encounter', id: 'visit', subject: { reference: 'Patient/patient-1' } }] }
    const rowIds = (source: ClinicalReconciliationResult) => {
      const ids = createClinicalSourceProjectionIds(source)
      return source.graph.nodes.filter(node => ['Observation', 'DiagnosticReport'].includes(node.resource.resourceType)).map(node => ids.get(node.key))
    }
    const initial = reconcileClinicalSources([clinical])
    const complete = reconcileClinicalSources([clinical, patient('1'), encounter])
    expect(initial.graph.references.some(edge => edge.path === 'subject' && edge.status === 'unresolved')).toBe(true)
    expect(complete.graph.references.some(edge => edge.path === 'subject' && edge.status === 'resolved')).toBe(true)
    expect(rowIds(complete)).toEqual(rowIds(initial))
    expect(rowIds(reconcileClinicalSources([clinical, encounter, patient('2')]))).toEqual(rowIds(initial))
  })

  it('assigns the same ID to exact copies across query generations without putting generation in the ID', () => {
    const resource = { resourceType: 'Observation', id: 'o-1', meta: { versionId: '3' }, valueQuantity: { value: 7 } }
    const source = reconcileClinicalSources([
      { ...scope, generation: 'query-1', resources: [{ resource, fullUrl: 'https://ehr.example/fhir/Observation/o-1' }] },
      { ...scope, generation: 'query-2', resources: [{ resource: { ...resource, valueQuantity: { value: 7 } }, fullUrl: 'https://ehr.example/fhir/Observation/o-1' }] },
    ])
    const ids = createClinicalSourceProjectionIds(source)
    const nodes = source.graph.nodes.filter((node) => node.resource.resourceType === 'Observation')
    expect(nodes).toHaveLength(2)
    expect(ids.get(nodes[0].key)).toBe(ids.get(nodes[1].key))
    expect(ids.get(nodes[0].key)).toMatch(/^[A-Za-z0-9.-]{1,64}$/)
  })

  it('separates versions, payload revisions, and distinct fullUrls', () => {
    const source = reconcileClinicalSources([{
      ...scope,
      generation: 'query',
      resources: [
        { resource: { resourceType: 'Observation', id: 'same', meta: { versionId: '1' }, valueInteger: 1 }, fullUrl: 'https://ehr.example/fhir/Observation/same' },
        { resource: { resourceType: 'Observation', id: 'same', meta: { versionId: '2' }, valueInteger: 1 }, fullUrl: 'https://ehr.example/fhir/Observation/same' },
        { resource: { resourceType: 'Observation', id: 'same', meta: { versionId: '1' }, valueInteger: 2 }, fullUrl: 'https://ehr.example/fhir/Observation/same' },
        { resource: { resourceType: 'Observation', id: 'same', meta: { versionId: '1' }, valueInteger: 1 }, fullUrl: 'urn:uuid:other-copy' },
      ],
    }])
    const nodes = source.graph.nodes.filter((node) => node.resource.resourceType === 'Observation')
    const ids = createClinicalSourceProjectionIds(source)
    expect(new Set(nodes.map((node) => ids.get(node.key))).size).toBe(4)
  })

  it('uses stable parent identity for contained resources and includes them in the result map', () => {
    const capture = (generation: string) => ({
      ...scope,
      generation,
      resources: [
        { resourceType: 'List', id: 'a', contained: [{ resourceType: 'Observation', id: 'member', valueInteger: 1 }] },
        { resourceType: 'List', id: 'b', contained: [{ resourceType: 'Observation', id: 'member', valueInteger: 1 }] },
      ],
    })
    const source = reconcileClinicalSources([capture('one'), capture('two')])
    const ids = createClinicalSourceProjectionIds(source)
    const contained = source.graph.nodes.filter((node) => node.isContained && node.resource.resourceType === 'Observation')
    expect(contained).toHaveLength(4)
    expect(ids.get(contained[0].key)).toBe(ids.get(contained[2].key))
    expect(ids.get(contained[1].key)).toBe(ids.get(contained[3].key))
    expect(ids.get(contained[0].key)).not.toBe(ids.get(contained[1].key))
  })

  it('retains identical anonymous event occurrences with deterministic IDs for repeated input', () => {
    const capture = { ...scope, generation: 'query', resources: [
      { resourceType: 'Observation', status: 'final', valueInteger: 4 },
      { resourceType: 'Observation', status: 'final', valueInteger: 4 },
    ] }
    const source = reconcileClinicalSources([capture])
    const first = createClinicalSourceProjectionIds(source)
    const second = createClinicalSourceProjectionIds(reconcileClinicalSources([capture]))
    const nodes = source.graph.nodes.filter((node) => node.resource.resourceType === 'Observation')
    expect(nodes).toHaveLength(2)
    expect(first.get(nodes[0].key)).not.toBe(first.get(nodes[1].key))
    expect(nodes.map((node) => first.get(node.key))).toEqual(nodes.map((node) => second.get(node.key)))
  })

  it('keeps anonymous events from independent captures distinct in separate and combined projections', () => {
    const event = { resourceType: 'Observation', status: 'final', valueInteger: 4 }
    const firstCapture = { ...scope, generation: 'query-capture', resources: [event] }
    const secondCapture = { ...scope, generation: 'include-capture', resources: [event] }
    const firstSource = reconcileClinicalSources([firstCapture])
    const secondSource = reconcileClinicalSources([secondCapture])
    const firstNode = firstSource.graph.nodes.find((node) => node.resource.resourceType === 'Observation')!
    const secondNode = secondSource.graph.nodes.find((node) => node.resource.resourceType === 'Observation')!
    const firstId = createClinicalSourceProjectionIds(firstSource).get(firstNode.key)
    const secondId = createClinicalSourceProjectionIds(secondSource).get(secondNode.key)
    expect(firstId).not.toBe(secondId)

    const combined = reconcileClinicalSources([firstCapture, secondCapture])
    const combinedIds = createClinicalSourceProjectionIds(combined)
    const combinedNodes = combined.graph.nodes.filter((node) => node.resource.resourceType === 'Observation')
    expect(combinedNodes).toHaveLength(2)
    expect(combinedIds.get(combinedNodes[0].key)).not.toBe(combinedIds.get(combinedNodes[1].key))
  })

  it('keeps contained children under anonymous parents capture-scoped', () => {
    const capture = (generation: string) => ({
      ...scope,
      generation,
      resources: [{ resourceType: 'List', contained: [{ resourceType: 'Observation', id: 'member', valueInteger: 1 }] }],
    })
    const source = reconcileClinicalSources([capture('one'), capture('two')])
    const ids = createClinicalSourceProjectionIds(source)
    const children = source.graph.nodes.filter((node) => node.isContained && node.resource.resourceType === 'Observation')
    expect(children).toHaveLength(2)
    expect(ids.get(children[0].key)).not.toBe(ids.get(children[1].key))
  })

  it('throws instead of silently reusing an ID when content hashes collide', () => {
    const source = reconcileClinicalSources([{
      ...scope,
      generation: 'query',
      resources: [
        { resourceType: 'DiagnosticReport', id: 'r', status: 'final', conclusion: 'first' },
        { resourceType: 'DiagnosticReport', id: 'r', status: 'final', conclusion: 'second' },
      ],
    }])
    const collided = {
      ...source,
      graph: {
        ...source.graph,
        nodes: source.graph.nodes.map((node) => ({ ...node, contentHash: 'forced-collision' })),
      },
    } as unknown as ClinicalReconciliationResult
    expect(() => createClinicalSourceProjectionIds(collided)).toThrow(/hash collision/i)
  })

  it('checks parent payload equality when parent content hashes collide', () => {
    const source = reconcileClinicalSources([{
      ...scope,
      generation: 'query',
      resources: [
        { resourceType: 'List', id: 'list', note: [{ text: 'first' }], contained: [{ resourceType: 'Observation', id: 'member', valueInteger: 1 }] },
        { resourceType: 'List', id: 'list', note: [{ text: 'second' }], contained: [{ resourceType: 'Observation', id: 'member', valueInteger: 1 }] },
      ],
    }])
    const collided = {
      ...source,
      graph: {
        ...source.graph,
        nodes: source.graph.nodes.map((node) => node.resource.resourceType === 'List'
          ? { ...node, contentHash: 'forced-parent-collision' }
          : node),
      },
    } as unknown as ClinicalReconciliationResult
    expect(() => createClinicalSourceProjectionIds(collided)).toThrow(/parent identity metadata has different resources/i)
  })

  it('returns only Observation and DiagnosticReport node keys', () => {
    const source = reconcileClinicalSources([{
      ...scope,
      generation: 'query',
      resources: [
        { resourceType: 'Patient', id: 'p' },
        { resourceType: 'Observation', id: 'o', valueString: 'x' },
        { resourceType: 'DiagnosticReport', id: 'r' },
      ],
    }])
    const ids = createClinicalSourceProjectionIds(source)
    expect(ids.size).toBe(2)
    expect([...ids.keys()].every((key) => ['Observation', 'DiagnosticReport'].includes(source.graph.nodes.find((node) => node.key === key)!.resource.resourceType))).toBe(true)
  })

  it('keeps identical panels distinct when their resolved members differ across captures', () => {
    const capture = (generation: string, value: number) => ({
      ...scope,
      generation,
      resources: [
        { resourceType: 'Observation', id: 'panel', hasMember: [{ reference: 'Observation/leaf' }] },
        { resourceType: 'Observation', id: 'leaf', valueInteger: value },
        { resourceType: 'DiagnosticReport', id: `report-${generation}`, result: [{ reference: 'Observation/panel' }] },
      ],
    })
    const source = reconcileClinicalSources([capture('capture-a', 7), capture('capture-b', 9)])
    const panels = source.graph.nodes.filter((node) => node.resource.id === 'panel')
    expect(panels).toHaveLength(2)
    expect(selectClinicalSourceNodes(source).filter((node) => node.resource.id === 'panel')).toHaveLength(2)
    const ids = createClinicalSourceProjectionIds(source)
    expect(ids.get(panels[0].key)).not.toBe(ids.get(panels[1].key))
    expect(source.evidence.sameRecord.some((item) => item.nodeKeys.every((key) => panels.some((panel) => panel.key === key)))).toBe(false)
  })

  it('merges identical resolved context across generations and terminates on reference cycles', () => {
    const capture = (generation: string) => ({
      ...scope,
      generation,
      resources: [
        { resourceType: 'Observation', id: 'panel', hasMember: [{ reference: 'Observation/leaf' }] },
        { resourceType: 'Observation', id: 'leaf', valueInteger: 7, hasMember: [{ reference: 'Observation/panel' }] },
      ],
    })
    const source = reconcileClinicalSources([capture('capture-a'), capture('capture-b')])
    const panels = source.graph.nodes.filter((node) => node.resource.id === 'panel')
    expect(selectClinicalSourceNodes(source).filter((node) => node.resource.id === 'panel')).toHaveLength(1)
    const ids = createClinicalSourceProjectionIds(source)
    expect(ids.get(panels[0].key)).toBe(ids.get(panels[1].key))
    const reversed = { ...source, graph: { ...source.graph, nodes: [...source.graph.nodes].reverse() } } as typeof source
    const reversedIds = createClinicalSourceProjectionIds(reversed)
    expect(panels.map((node) => ids.get(node.key))).toEqual(panels.map((node) => reversedIds.get(node.key)))
  })

  it('treats multiple equivalent resolved transmission targets as one context target', () => {
    const origin = { resourceType: 'DiagnosticReport', id: 'report', result: [{ reference: 'Observation/leaf' }] }
    const leaf = { resourceType: 'Observation', id: 'leaf', valueInteger: 7 }
    const single = reconcileClinicalSources([
      { ...scope, generation: 'origin', resources: [origin] },
      { ...scope, generation: 'leaf-copy-a', resources: [leaf] },
    ])
    const repeated = reconcileClinicalSources([
      { ...scope, generation: 'origin', resources: [origin] },
      { ...scope, generation: 'leaf-copy-a', resources: [leaf] },
      { ...scope, generation: 'leaf-copy-b', resources: [leaf] },
    ])
    const singleReport = single.graph.nodes.find((node) => node.resource.resourceType === 'DiagnosticReport')!
    const repeatedReport = repeated.graph.nodes.find((node) => node.resource.resourceType === 'DiagnosticReport')!
    expect(repeated.graph.references.find((edge) => edge.origin.key === repeatedReport.key)?.targetKeys).toHaveLength(2)
    expect(createClinicalSourceProjectionIds(single).get(singleReport.key)).toBe(
      createClinicalSourceProjectionIds(repeated).get(repeatedReport.key),
    )
  })

  it('keeps same-payload panels distinct when ambiguous candidate sets have different contexts', () => {
    const capture = (generation: string, values: [number, number]) => ({
      ...scope,
      generation,
      resources: [
        { resourceType: 'Observation', id: 'panel', hasMember: [{ reference: 'Observation/x' }] },
        { resource: { resourceType: 'Observation', id: 'x', valueInteger: values[0] }, fullUrl: 'urn:uuid:candidate-a' },
        { resource: { resourceType: 'Observation', id: 'x', valueInteger: values[1] }, fullUrl: 'urn:uuid:candidate-b' },
      ],
    })
    const source = reconcileClinicalSources([capture('capture-a', [7, 8]), capture('capture-b', [9, 10])])
    const panels = source.graph.nodes.filter(node => node.resource.id === 'panel')
    expect(source.graph.references.filter(edge => panels.some(panel => panel.key === edge.origin.key)).map(edge => edge.status)).toEqual(['ambiguous', 'ambiguous'])
    expect(selectClinicalSourceNodes(source).filter(node => node.resource.id === 'panel')).toHaveLength(2)
    const ids = createClinicalSourceProjectionIds(source)
    expect(ids.get(panels[0].key)).not.toBe(ids.get(panels[1].key))
  })

  it('merges ambiguous edges with the same candidate contexts across generations', () => {
    const capture = (generation: string) => ({
      ...scope,
      generation,
      resources: [
        { resourceType: 'Observation', id: 'panel', hasMember: [{ reference: 'Observation/x' }] },
        { resource: { resourceType: 'Observation', id: 'x', valueInteger: 7 }, fullUrl: 'urn:uuid:candidate-a' },
        { resource: { resourceType: 'Observation', id: 'x', valueInteger: 8 }, fullUrl: 'urn:uuid:candidate-b' },
      ],
    })
    const source = reconcileClinicalSources([capture('capture-a'), capture('capture-b')])
    const panels = source.graph.nodes.filter(node => node.resource.id === 'panel')
    expect(source.graph.references.filter(edge => panels.some(panel => panel.key === edge.origin.key)).map(edge => edge.status)).toEqual(['ambiguous', 'ambiguous'])
    expect(selectClinicalSourceNodes(source).filter(node => node.resource.id === 'panel')).toHaveLength(1)
    const ids = createClinicalSourceProjectionIds(source)
    expect(ids.get(panels[0].key)).toBe(ids.get(panels[1].key))
  })
})


describe('repeated source selection', () => {
  it('scans an immutable graph once and isolates edits to the returned list and new captures', () => {
    const capture = (valueInteger: number) => reconcileClinicalSources([{
      ...scope, generation: 'same',
      resources: [{ resourceType: 'Observation', id: 'one', valueInteger, subject: { reference: 'Patient/patient-1' } }],
    }])
    const source = capture(1)
    const next = capture(2)
    const filter = jest.spyOn(Array.prototype, 'filter')
    try {
      const rows = selectClinicalSourceNodes(source)
      rows.length = 0
      const repeated = selectClinicalSourceNodes(source)
      const fresh = selectClinicalSourceNodes(next)
      const scans = filter.mock.contexts.reduce((n, array) => n + Number(array === source.graph.nodes), 0)
      expect(repeated.map(node => node.resource.valueInteger)).toEqual([1])
      expect(fresh.map(node => node.resource.valueInteger)).toEqual([2])
      expect(scans).toBe(1)
    } finally {
      filter.mockRestore()
    }
  })
})
