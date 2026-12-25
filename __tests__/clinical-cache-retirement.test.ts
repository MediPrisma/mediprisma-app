import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { releaseRetiredImports, refreshAfterImport } from '@/src/application/hooks/clinical-data/clinical-session-cache'
import { LOCAL_BUNDLE_STORAGE_KEY, localBundleMarker } from '@/src/infrastructure/fhir/services/local-bundle-scope'
import { notifyBundleChanged, notifyBundleChangeSettled } from '@/src/shared/utils/reset-on-bundle-change'

it('retires only unused old local sources and rows, retaining active observers until detached', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  const stop = releaseRetiredImports(client)
  const key = (scope: string, unit = 'observations') => ['clinical-data', 'same', unit, scope]
  const old = key('import-old'), source = key('import-old', '__source')
  const keep = [key('import-new'), key('non-local'), ['patient'], ['other', 'same', 'labs', 'import-old']]
  sessionStorage.setItem(LOCAL_BUNDLE_STORAGE_KEY, localBundleMarker('old'))
  for (const k of [...keep, old, source]) client.setQueryData(k, 'record')
  const detach = new QueryObserver(client, { queryKey: old, enabled: false }).subscribe(() => {})
  try {
    sessionStorage.setItem(LOCAL_BUNDLE_STORAGE_KEY, localBundleMarker('new'))
    notifyBundleChanged()
    notifyBundleChangeSettled()
    expect(client.getQueryData(source)).toBeUndefined()
    expect(client.getQueryData(old)).toBe('record')
    detach()
    await Promise.resolve()
    expect(client.getQueryData(old)).toBeUndefined()
    for (const k of keep) expect(client.getQueryData(k)).toBe('record')
    sessionStorage.removeItem(LOCAL_BUNDLE_STORAGE_KEY)
    notifyBundleChanged()
    expect(client.getQueryData(keep[0])).toBeUndefined()
  } finally {
    detach()
    stop()
    client.clear()
    sessionStorage.removeItem(LOCAL_BUNDLE_STORAGE_KEY)
  }
})

it('does not refetch a retired patient query against a replacement with the same patient ID', async () => {
  const client = new QueryClient()
  const calls: string[] = []
  sessionStorage.setItem(LOCAL_BUNDLE_STORAGE_KEY, localBundleMarker('new'))
  const detach = [['patient'], ['clinical-data', 'same', 'observations', 'import-old'],
    ['clinical-data', 'same', 'observations', 'import-new'], ['clinical-data', 'same', 'observations', 'non-local']]
    .map(queryKey => new QueryObserver(client, { queryKey, staleTime: Infinity, initialData: 'original',
      queryFn: async () => { calls.push(queryKey[3] ?? queryKey[0]); return 'updated' },
    }).subscribe(() => {}))
  try {
    await refreshAfterImport(client)
    expect(calls.sort()).toEqual(['import-new', 'non-local', 'patient'])
  } finally {
    detach.forEach(stop => stop())
    client.clear()
    sessionStorage.removeItem(LOCAL_BUNDLE_STORAGE_KEY)
  }
})
