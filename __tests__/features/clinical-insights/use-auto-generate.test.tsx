import { act, renderHook, waitFor } from '@testing-library/react'
import { MAX_AUTO_ATTEMPTS_PER_PANEL, useAutoGenerate } from '@/features/clinical-insights/hooks/useAutoGenerate'
import { stopProgressiveImport, useProgressiveImportStore } from '@/src/application/stores/progressive-import.store'
import { useIntranetFallbackStore } from '@/src/application/stores/intranet-fallback.store'
import { VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID } from '@/src/application/launch/medcloud-launch-context'
import { MODEL_PREF_DEFAULTS } from '@/src/application/stores/model-prefs.store'

const basePanel = {
  id: 'summary-card',
  prompt: 'Summarize the record',
  showInSummary: true,
}

describe('useAutoGenerate', () => {
  beforeEach(() => useProgressiveImportStore.setState({ current: null, pendingRunId: null, stoppedRuns: {} }))
  // The per-module autoGenerate toggle is the ONLY background-run control;
  // there is no separate consent layer above it.
  it('runs only modules whose autoGenerate toggle is on, and only once', async () => {
    const runPanels = jest.fn(async () => undefined)
    const { rerender } = renderHook(
      ({ autoGenerate }) => useAutoGenerate({
        panels: [{ ...basePanel, autoGenerate }],
        canGenerate: true,
        context: 'patient context',
        scopeIdentity: 'scope-a',
        modelId: 'gpt-5.4-nano',
        runPanels,
        runScope: 'local:import-a',
      }),
      { initialProps: { autoGenerate: false } },
    )

    expect(runPanels).not.toHaveBeenCalled()

    rerender({ autoGenerate: true })
    await waitFor(() => expect(runPanels).toHaveBeenCalledWith(['summary-card'], { automatic: true }))

    rerender({ autoGenerate: true })
    expect(runPanels).toHaveBeenCalledTimes(1)
  })

  it.each(['patient-changed', 'privacy-stale'] as const)('does not start custom background modules after %s before readiness', async phase => {
    const runPanels = jest.fn(async () => undefined)
    useProgressiveImportStore.setState({ current: { runId: 'run-a', importId: 'import-a', phase: 'waiting' } })
    const { rerender } = renderHook(({ ready }) => useAutoGenerate({
      panels: [{ ...basePanel, autoGenerate: true }], canGenerate: ready, context: 'patient context', scopeIdentity: 'scope-a',
      modelId: 'gpt-5.4-nano', runPanels, runScope: 'local:import-a',
    }), { initialProps: { ready: false } })
    act(() => stopProgressiveImport('run-a', phase))
    rerender({ ready: true })
    expect(runPanels).not.toHaveBeenCalled()
  })

  it('院內失敗後改用雲端 Gemini：失敗的模組不以新模型自動重送（#773）', async () => {
    const runPanels = jest.fn(async () => undefined)
    useIntranetFallbackStore.getState().reset()
    const panels = [{ ...basePanel, autoGenerate: true }]
    const { rerender } = renderHook(({ modelId, failed }) => useAutoGenerate({
      panels, canGenerate: true, context: 'patient context', scopeIdentity: 'scope-a', modelId, runPanels,
      runScope: 'local:import-a', panelStatus: failed ? { 'summary-card': { error: new Error('timeout') } } : undefined,
    }), { initialProps: { modelId: VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID as string, failed: false } })
    await waitFor(() => expect(runPanels).toHaveBeenCalledTimes(1))
    rerender({ modelId: VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID, failed: true })
    act(() => useIntranetFallbackStore.getState().choose('gemini'))
    rerender({ modelId: MODEL_PREF_DEFAULTS.insights, failed: true })
    await act(async () => { await Promise.resolve() })
    expect(runPanels).toHaveBeenCalledTimes(1)
    useIntranetFallbackStore.getState().reset()
  })

  it('同一批次第一個已失敗但還沒發布時改用 Gemini：已送出的模組都不自動重送（#773）', async () => {
    const runPanels = jest.fn(() => new Promise<void>(() => {}))
    useIntranetFallbackStore.getState().reset()
    const panels = [{ ...basePanel, autoGenerate: true }, { ...basePanel, id: 'second-card', prompt: 'Second', autoGenerate: true }]
    const { rerender } = renderHook(({ modelId }) => useAutoGenerate({
      panels, canGenerate: true, context: 'patient context', scopeIdentity: 'scope-a', modelId, runPanels,
      runScope: 'local:import-a',
    }), { initialProps: { modelId: VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID as string } })
    await waitFor(() => expect(runPanels).toHaveBeenCalledTimes(1))
    act(() => useIntranetFallbackStore.getState().choose('gemini'))
    rerender({ modelId: MODEL_PREF_DEFAULTS.insights })
    await act(async () => { await Promise.resolve() })
    expect(runPanels).toHaveBeenCalledTimes(1)
    useIntranetFallbackStore.getState().reset()
  })

  it('does not run in the background while generation is not possible', async () => {
    const runPanels = jest.fn(async () => undefined)
    renderHook(() => useAutoGenerate({
      panels: [{ ...basePanel, autoGenerate: true }],
      canGenerate: false,
      context: 'patient context',
      scopeIdentity: 'scope-a',
      modelId: 'gpt-5.4-nano',
      runPanels,
      runScope: 'local:import-a',
    }))

    expect(runPanels).not.toHaveBeenCalled()
  })
})

// Guard for the 2026-12-14 incident: one browser auto-ran the 「變化摘要」
// module 120 times in a minute, each request superseding the previous one, so
// the panel never got a result. Any input that flips between two values while
// the panel has no text yet must not restart the automatic run.
describe('useAutoGenerate does not loop on flipping inputs', () => {
  beforeEach(() => useProgressiveImportStore.setState({ current: null, pendingRunId: null, stoppedRuns: {} }))
  const LOOP_HINT = 'Automatic runs must be remembered per source scope (scopeIdentity) + model + panel template, '
    + 'not per last-seen value; otherwise a value flipping A→B→A restarts and supersedes the run forever.'
  type Props = {
    context?: string; scopeIdentity?: string; modelId?: string; runScope?: string
    otherPrompt?: string; ownPrompt?: string; failed?: boolean
  }
  const setup = (initial: Props = {}) => {
    const runPanels = jest.fn(async () => undefined)
    const hook = renderHook((p: Props) => useAutoGenerate({
      panels: [
        { ...basePanel, id: 'changes', autoGenerate: true, promptSig: p.ownPrompt ?? 'own-v1' },
        { ...basePanel, id: 'other', autoGenerate: false, promptSig: p.otherPrompt ?? 'other-v1' },
      ],
      canGenerate: true,
      context: p.context ?? 'context A',
      scopeIdentity: p.scopeIdentity ?? 'scope-a',
      modelId: p.modelId ?? 'gpt-5.4-nano',
      runPanels,
      responses: {},
      panelStatus: p.failed ? { changes: { error: new Error('boom') } } : {},
      runScope: p.runScope ?? 'user:a',
    }), { initialProps: initial })
    const flip = (n: number, make: (i: number) => Props) => {
      for (let i = 0; i < n; i++) hook.rerender(make(i))
    }
    return { runPanels, flip, rerender: hook.rerender }
  }
  const expectRuns = (runPanels: jest.Mock, n: number) => {
    if (runPanels.mock.calls.length !== n) {
      throw new Error(`runPanels called ${runPanels.mock.calls.length} times, expected ${n}. ${LOOP_HINT}`)
    }
  }

  it.each<[string, (i: number) => Props]>([
    ['fitted context', (i) => ({ context: i % 2 ? 'context B' : 'context A' })],
    ['another panel\'s template', (i) => ({ otherPrompt: i % 2 ? 'other-v2' : 'other-v1' })],
    ['access scope without a failure', (i) => ({ runScope: i % 2 ? 'auth:b' : 'user:a' })],
  ])('runs once while the %s flips 120 times', (_label, make) => {
    const { runPanels, flip } = setup()
    flip(120, make)
    expectRuns(runPanels, 1)
  })

  it.each<[string, (i: number) => Props]>([
    ['model', (i) => ({ modelId: i % 2 ? 'gpt-6.1-sol' : 'gpt-5.4-nano' })],
    ['panel\'s own template', (i) => ({ ownPrompt: i % 2 ? 'own-v2' : 'own-v1' })],
  ])('stops at the per-panel cap when the %s keeps flipping', (_label, make) => {
    const { runPanels, flip } = setup()
    flip(120, make)
    expectRuns(runPanels, MAX_AUTO_ATTEMPTS_PER_PANEL)
  })

  // A → B → A while B is still generating: A must run again so the newer
  // A request supersedes B, instead of B's text being shown and cached as A's.
  it('re-runs the original template after a template change is reverted', () => {
    const { runPanels, rerender } = setup()
    rerender({ ownPrompt: 'own-v2' })
    rerender({ ownPrompt: 'own-v1' })
    rerender({ ownPrompt: 'own-v1', context: 'context B' })
    expectRuns(runPanels, 3)
  })

  it('retries a failed panel once per access scope, never in a loop', () => {
    const { runPanels, flip } = setup({ failed: true })
    flip(120, (i) => ({ failed: true, runScope: i % 2 ? 'own-key' : 'user:a' }))
    expectRuns(runPanels, 2)
  })

  it('runs again when the clinical source or the panel\'s own template really changes', () => {
    const { runPanels, rerender } = setup()
    rerender({ scopeIdentity: 'scope-b' })
    rerender({ scopeIdentity: 'scope-b', ownPrompt: 'own-v2' })
    expectRuns(runPanels, 3)
  })

  it('does not run before the source scope is ready', () => {
    const { runPanels } = setup({ scopeIdentity: '' })
    expectRuns(runPanels, 0)
  })
})
