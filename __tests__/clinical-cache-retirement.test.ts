import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { releaseRetiredImports } from '@/src/application/hooks/clinical-data/clinical-session-cache'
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
