import { cleanup, render, waitFor } from '@testing-library/react'
import {
  IntranetTvghbrainProvider,
  intranetAiGatewayReachable,
} from '@/src/application/providers/intranet-tvghbrain.provider'
import {
  createVghtpeTvghbrainRuntimeProfile,
  VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID,
  VGTPE_TVGHBRAIN_GATEWAY_PROFILE_ID,
  VGTPE_TVGHBRAIN_PROFILE_ID,
} from '@/src/application/launch/medcloud-launch-context'
import { useAiConfigStore } from '@/src/application/stores/ai-config.store'
import { useSummaryPrefsStore } from '@/src/application/stores/medical-summary-prefs.store'
import { MEDICAL_SUMMARY_MODEL_ID } from '@/src/core/use-cases/medical-summary/generate-medical-summary.use-case'

const origin = 'https://ai-vghtpe.mediprisma.tw'
const previousOrigin = process.env.NEXT_PUBLIC_INTRANET_AI_ORIGIN
const originalFetch = globalThis.fetch
const originalPermissions = Object.getOwnPropertyDescriptor(navigator, 'permissions')

function setPermission(state: PermissionState | null) {
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: state === null ? undefined : { query: jest.fn(async () => ({ state })) },
  })
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_INTRANET_AI_ORIGIN = origin
  useAiConfigStore.setState({ openAiCompatibleProfiles: [] })
  setPermission('granted')
})
afterEach(() => {
  cleanup()
  globalThis.fetch = originalFetch
  if (previousOrigin === undefined) delete process.env.NEXT_PUBLIC_INTRANET_AI_ORIGIN
  else process.env.NEXT_PUBLIC_INTRANET_AI_ORIGIN = previousOrigin
  if (originalPermissions) Object.defineProperty(navigator, 'permissions', originalPermissions)
})

const ids = () => useAiConfigStore.getState().openAiCompatibleProfiles.map((profile) => profile.profileId)

test('reaching the gateway adds keyless TVGHBrain after the direct profile, and leaving removes it', async () => {
  globalThis.fetch = jest.fn(async () => ({ ok: true }) as Response) as typeof fetch
  useAiConfigStore.getState().setRuntimeOpenAiCompatibleProfile(createVghtpeTvghbrainRuntimeProfile('runtime-secret'))
  const { unmount } = render(<IntranetTvghbrainProvider><div>app</div></IntranetTvghbrainProvider>)
  await waitFor(() => expect(ids()).toEqual([VGTPE_TVGHBRAIN_PROFILE_ID, VGTPE_TVGHBRAIN_GATEWAY_PROFILE_ID]))
  const gateway = useAiConfigStore.getState().openAiCompatibleProfiles[1]
  expect(gateway).toMatchObject({ baseUrl: `${origin}/v1`, modelId: 'tvghbrain3.5', transport: 'intranet-ai-gateway', runtimeOnly: true })
  expect(gateway.apiKey ?? null).toBeNull()
  expect(jest.mocked(globalThis.fetch).mock.calls[0][0]).toBe(`${origin}/health`)
  unmount()
  expect(ids()).toEqual([VGTPE_TVGHBRAIN_PROFILE_ID])
})

test('off the hospital network the option never appears and a saved choice falls back', async () => {
  globalThis.fetch = jest.fn(async () => { throw new TypeError('Failed to fetch') }) as typeof fetch
  useSummaryPrefsStore.setState({ modelId: VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID })
  render(<IntranetTvghbrainProvider><div>app</div></IntranetTvghbrainProvider>)
  await waitFor(() => expect(useSummaryPrefsStore.getState().modelId).toBe(MEDICAL_SUMMARY_MODEL_ID))
  expect(ids()).toEqual([])
})

test('院區入口上連不上：保留醫師的 gateway 選擇並裝上選項，由改用 Gemini 的詢問決定', async () => {
  window.history.replaceState(null, '', '/app/?site=vghtpe')
  try {
    globalThis.fetch = jest.fn(async () => { throw new TypeError('Failed to fetch') }) as typeof fetch
    useSummaryPrefsStore.setState({ modelId: VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID })
    render(<IntranetTvghbrainProvider><div>app</div></IntranetTvghbrainProvider>)
    await waitFor(() => expect(ids()).toEqual([VGTPE_TVGHBRAIN_GATEWAY_PROFILE_ID]))
    expect(useSummaryPrefsStore.getState().modelId).toBe(VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID)
  } finally {
    window.history.replaceState(null, '', '/')
  }
})

test('probes only when local-network access is already granted, so no permission prompt is added', async () => {
  const fetchImpl = jest.fn(async () => ({ ok: true }) as Response) as unknown as typeof fetch
  for (const state of ['prompt', 'denied', null] as const) {
    setPermission(state)
    expect(await intranetAiGatewayReachable(origin, fetchImpl)).toBe(false)
  }
  Object.defineProperty(navigator, 'permissions', {
    configurable: true, value: { query: jest.fn(async () => { throw new Error('unsupported') }) },
  })
  expect(await intranetAiGatewayReachable(origin, fetchImpl)).toBe(false)
  expect(fetchImpl).not.toHaveBeenCalled()
  setPermission('granted')
  expect(await intranetAiGatewayReachable(origin, fetchImpl)).toBe(true)
})

test('a build without the intranet origin does nothing', async () => {
  delete process.env.NEXT_PUBLIC_INTRANET_AI_ORIGIN
  globalThis.fetch = jest.fn() as unknown as typeof fetch
  render(<IntranetTvghbrainProvider><div>app</div></IntranetTvghbrainProvider>)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(globalThis.fetch).not.toHaveBeenCalled()
})

test('the probe tells not-authorized, unreachable, error and ok apart, and reports each', async () => {
  const { onIntranetConnectionOutcome } = await import('@/src/shared/utils/intranet-connection')
  const { intranetAiGatewayStatus } = await import('@/src/application/providers/intranet-tvghbrain.provider')
  const seen: string[] = []
  const stop = onIntranetConnectionOutcome((outcome) => seen.push(outcome))
  setPermission('prompt')
  expect(await intranetAiGatewayStatus(origin, jest.fn() as unknown as typeof fetch)).toBe('not-authorized')
  setPermission('granted')
  expect(await intranetAiGatewayStatus(origin, (async () => { throw new TypeError('Failed to fetch') }) as typeof fetch)).toBe('unreachable')
  expect(await intranetAiGatewayStatus(origin, (async () => ({ ok: false, status: 502 }) as Response) as typeof fetch)).toBe('error')
  expect(await intranetAiGatewayStatus(origin, (async () => ({ ok: true }) as Response) as typeof fetch)).toBe('ok')
  stop()
  expect(seen).toEqual(['not-authorized', 'unreachable', 'error', 'ok'])
})
