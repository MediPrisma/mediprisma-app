/**
 * @jest-environment-options {"url": "https://mediprisma.tw/"}
 */
// Usage-analytics adapter — the allowlist IS the privacy boundary, so these
// tests are about what does NOT get sent as much as what does.
//
// jsdom's `window.location` is non-configurable, so the enabled hostname comes
// from the docblock above. The disabled-hostname case needs a different origin
// and therefore lives in usage-analytics-disabled.test.ts.

// Module scope (no top-level import in this file).
export {}

const mockLogEvent = jest.fn()
const mockSetUserProperties = jest.fn()
const mockInitializeAnalytics = jest.fn(() => ({ app: 'test-app' }))
const mockIsSupported = jest.fn(async () => true)

jest.mock('firebase/analytics', () => ({
  logEvent: mockLogEvent,
  setUserProperties: mockSetUserProperties,
  initializeAnalytics: mockInitializeAnalytics,
  isSupported: mockIsSupported,
}))

jest.mock('@/src/shared/config/firebase.config', () => ({
  app: { name: 'test-app' },
}))

type AdapterModule = typeof import('@/src/infrastructure/telemetry/usage-analytics')
/** Loose view of the API so the allowlist can be probed with invalid input. */
type LooseTrack = (name: string, params: Record<string, unknown>) => void
type LooseProps = (props: Record<string, unknown>) => void

const fixedPage = {
  page_location: 'https://mediprisma.tw/app/',
  page_referrer: 'https://mediprisma.tw/',
  page_title: 'MediPrisma',
  ignore_referrer: true,
}

let idleCallbacks: Array<() => void> = []

async function loadAdapter(): Promise<AdapterModule> {
  jest.resetModules()
  return import('@/src/infrastructure/telemetry/usage-analytics')
}

/** Run the queued idle callback and let the dynamic import / isSupported settle. */
async function runIdleAndSettle(): Promise<void> {
  const pending = idleCallbacks
  idleCallbacks = []
  for (const cb of pending) cb()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('usage-analytics adapter', () => {
  const originalMeasurementId = process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID
  const originalEmulator = process.env.NEXT_PUBLIC_FIREBASE_EMULATOR
  let warnSpy: jest.SpyInstance

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID = 'G-TEST'
    delete process.env.NEXT_PUBLIC_FIREBASE_EMULATOR
    mockLogEvent.mockClear()
    mockSetUserProperties.mockClear()
    mockInitializeAnalytics.mockClear()
    mockIsSupported.mockClear()
    idleCallbacks = []
    localStorage.clear()
    ;(window as unknown as { requestIdleCallback: (cb: () => void) => number })
      .requestIdleCallback = (cb: () => void) => {
        idleCallbacks.push(cb)
        return 1
      }
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warnSpy.mockRestore()
    delete (window as unknown as { requestIdleCallback?: unknown }).requestIdleCallback
    if (originalMeasurementId === undefined) delete process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID
    else process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID = originalMeasurementId
    if (originalEmulator === undefined) delete process.env.NEXT_PUBLIC_FIREBASE_EMULATOR
    else process.env.NEXT_PUBLIC_FIREBASE_EMULATOR = originalEmulator
  })

  describe('allowlist', () => {
    it('drops an unknown event name', async () => {
      const mod = await loadAdapter()
      ;(mod.trackEvent as unknown as LooseTrack)('prompt_text', { area: 'left' })
      await runIdleAndSettle()
      expect(mockInitializeAnalytics).not.toHaveBeenCalled()
      expect(mockLogEvent).not.toHaveBeenCalled()
    })

    it('drops the whole event when a param key is not allowlisted', async () => {
      const mod = await loadAdapter()
      ;(mod.trackEvent as unknown as LooseTrack)('view_open', {
        area: 'left',
        id: 'patient',
        trigger: 'user',
        // The exact shape a future careless caller might add.
        patient_name: '王小明',
      })
      await runIdleAndSettle()
      expect(mockLogEvent).not.toHaveBeenCalled()
    })

    it('drops the event when a free-text value exceeds 64 characters', async () => {
      const mod = await loadAdapter()
      ;(mod.trackEvent as unknown as LooseTrack)('view_open', {
        area: 'left',
        id: 'x'.repeat(65),
        trigger: 'auto',
      })
      await runIdleAndSettle()
      expect(mockLogEvent).not.toHaveBeenCalled()
    })

    it('drops the event when an enum param carries an unlisted value', async () => {
      const mod = await loadAdapter()
      ;(mod.trackEvent as unknown as LooseTrack)('view_open', {
        area: 'timeline',
        id: 'patient',
        trigger: 'user',
      })
      await runIdleAndSettle()
      expect(mockLogEvent).not.toHaveBeenCalled()
    })

    it('retains the launch event without its workstation code', async () => {
      const mod = await loadAdapter()
      mod.trackEvent('app_launch', {
        launch_source: 'medcloud2',
        site: 'vghtpe',
        workstation: 'OPD-3F-01',
      })
      await runIdleAndSettle()
      expect(mockLogEvent).toHaveBeenCalledWith(expect.anything(), 'app_launch', {
        ...fixedPage,
        launch_source: 'medcloud2',
        site: 'vghtpe',
      })
    })

    it('accepts a fully valid event', async () => {
      const mod = await loadAdapter()
      mod.trackEvent('chat_send', {
        source: 'chip',
        has_image: true,
        model_id: 'gemini-2.5-flash',
        agent_mode: false,
      })
      await runIdleAndSettle()
      expect(mockLogEvent).toHaveBeenCalledWith(expect.anything(), 'chat_send', {
        ...fixedPage,
        source: 'chip',
        has_image: true,
        agent_mode: false,
      })
    })
  })

  // Counts are validated locally and removed before GA4.
  describe('count parameters', () => {
    const counts = {
      resource_count: 1284,
      obs_count: 903,
      med_count: 61,
      doc_count: 42,
      encounter_count: 77,
      report_count: 118,
    }
    const base = {
      surface: 'summary',
      outcome: 'ok',
      model_id: 'gemini-2.5-flash',
      duration_bucket: '5to15',
    } as const

    const safeBase = { ...fixedPage, surface: base.surface, outcome: base.outcome, duration_bucket: base.duration_bucket }

    it('strips a full set of exact counts alongside the outcome', async () => {
      const mod = await loadAdapter()
      mod.trackEvent('ai_result', { ...base, ...counts })
      await runIdleAndSettle()
      expect(mockLogEvent).toHaveBeenCalledWith(expect.anything(), 'ai_result', {
        ...safeBase,
      })
    })

    it('strips zero counts too', async () => {
      const mod = await loadAdapter()
      const zeros = {
        resource_count: 0,
        obs_count: 0,
        med_count: 0,
        doc_count: 0,
        encounter_count: 0,
        report_count: 0,
      }
      mod.trackEvent('ai_result', { ...base, ...zeros })
      await runIdleAndSettle()
      expect(mockLogEvent).toHaveBeenCalledWith(expect.anything(), 'ai_result', {
        ...safeBase,
      })
    })

    it('reports the outcome alone when no chart is loaded', async () => {
      const mod = await loadAdapter()
      mod.trackEvent('ai_result', base)
      await runIdleAndSettle()
      // Absent, not zero: "nothing loaded" must not look like "loaded, empty".
      expect(mockLogEvent).toHaveBeenCalledWith(expect.anything(), 'ai_result', safeBase)
    })

    it('drops the event on a negative count', async () => {
      const mod = await loadAdapter()
      ;(mod.trackEvent as unknown as LooseTrack)('ai_result', {
        ...base,
        ...counts,
        obs_count: -1,
      })
      await runIdleAndSettle()
      expect(mockLogEvent).not.toHaveBeenCalled()
    })

    it('drops the event on a non-integer count', async () => {
      const mod = await loadAdapter()
      ;(mod.trackEvent as unknown as LooseTrack)('ai_result', {
        ...base,
        ...counts,
        med_count: 3.5,
      })
      await runIdleAndSettle()
      expect(mockLogEvent).not.toHaveBeenCalled()
    })

    it.each([
      ['a numeric string', '12'],
      ['NaN', Number.NaN],
      ['Infinity', Number.POSITIVE_INFINITY],
      ['null', null],
    ])('drops the event when a count is %s', async (_label, value) => {
      const mod = await loadAdapter()
      ;(mod.trackEvent as unknown as LooseTrack)('ai_result', {
        ...base,
        ...counts,
        doc_count: value,
      })
      await runIdleAndSettle()
      expect(mockLogEvent).not.toHaveBeenCalled()
    })

    it('removes loaded and fed counts from the same event', async () => {
      const mod = await loadAdapter()
      const fed = {
        fed_resource_count: 190,
        fed_obs_count: 120,
        fed_med_count: 20,
        fed_doc_count: 8,
        fed_encounter_count: 12,
        fed_report_count: 30,
      }
      mod.trackEvent('ai_result', { ...base, ...counts, ...fed })
      await runIdleAndSettle()
      expect(mockLogEvent).toHaveBeenCalledWith(expect.anything(), 'ai_result', {
        ...safeBase,
      })
    })

    it('strips a partial fed set', async () => {
      const mod = await loadAdapter()
      mod.trackEvent('ai_result', {
        ...base,
        surface: 'report_interp',
        fed_resource_count: 1,
        fed_report_count: 1,
      })
      await runIdleAndSettle()
      expect(mockLogEvent).toHaveBeenCalledWith(expect.anything(), 'ai_result', {
        ...safeBase,
        surface: 'report_interp',
      })
    })

    it('holds a fed count to the same integer rule', async () => {
      const mod = await loadAdapter()
      ;(mod.trackEvent as unknown as LooseTrack)('ai_result', {
        ...base,
        fed_obs_count: -3,
      })
      await runIdleAndSettle()
      expect(mockLogEvent).not.toHaveBeenCalled()
    })

    it('omits context_tokens on ai_result when the surface has an estimate', async () => {
      const mod = await loadAdapter()
      mod.trackEvent('ai_result', {
        surface: 'summary',
        outcome: 'ok',
        model_id: 'gemini-2.5-flash',
        duration_bucket: '5to15',
        context_tokens: 18_432,
      })
      await runIdleAndSettle()
      expect(mockLogEvent).toHaveBeenCalledWith(expect.anything(), 'ai_result', {
        ...fixedPage,
        surface: 'summary',
        outcome: 'ok',
        duration_bucket: '5to15',
      })
    })

    it('keeps the rest of ai_result when context_tokens is spread in as undefined', async () => {
      const mod = await loadAdapter()
      mod.trackEvent('ai_result', {
        surface: 'chat',
        outcome: 'ok',
        model_id: 'gemini-2.5-flash',
        duration_bucket: 'lt5',
        context_tokens: undefined,
      })
      await runIdleAndSettle()
      // An optional parameter left unset is an ABSENT parameter, not a
      // malformed one — the event must still be reported, without the key.
      expect(mockLogEvent).toHaveBeenCalledWith(expect.anything(), 'ai_result', {
        ...fixedPage,
        surface: 'chat',
        outcome: 'ok',
        duration_bucket: 'lt5',
      })
    })

    it('still drops ai_result when context_tokens is present but not a count', async () => {
      const mod = await loadAdapter()
      ;(mod.trackEvent as unknown as LooseTrack)('ai_result', {
        surface: 'chat',
        outcome: 'ok',
        model_id: 'gemini-2.5-flash',
        duration_bucket: 'lt5',
        context_tokens: -4,
      })
      await runIdleAndSettle()
      expect(mockLogEvent).not.toHaveBeenCalled()
    })
  })

  describe('enable gate', () => {
    it('never loads the SDK without a measurement id', async () => {
      delete process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID
      const mod = await loadAdapter()
      mod.trackEvent('handoff_copy', { mode: 'all' })
      await runIdleAndSettle()
      expect(mockIsSupported).not.toHaveBeenCalled()
      expect(mockInitializeAnalytics).not.toHaveBeenCalled()
      expect(mockLogEvent).not.toHaveBeenCalled()
    })

    it('never loads the SDK against the Firebase emulator', async () => {
      process.env.NEXT_PUBLIC_FIREBASE_EMULATOR = '1'
      const mod = await loadAdapter()
      mod.trackEvent('handoff_copy', { mode: 'all' })
      await runIdleAndSettle()
      expect(mockInitializeAnalytics).not.toHaveBeenCalled()
      expect(mockLogEvent).not.toHaveBeenCalled()
    })

    it('exposes the production hostnames as a single constant', async () => {
      const mod = await loadAdapter()
      expect(mod.ANALYTICS_HOSTNAME_ALLOWLIST).toEqual(['mediprisma.tw'])
    })

    it('initializes with page_view, Google Signals and ad personalization off', async () => {
      const mod = await loadAdapter()
      mod.trackEvent('handoff_copy', { mode: 'labs' })
      await runIdleAndSettle()
      expect(mockInitializeAnalytics).toHaveBeenCalledWith(expect.anything(), {
        config: {
          ...fixedPage,
          cookie_expires: 86400,
          cookie_update: false,
          send_page_view: false,
          allow_google_signals: false,
          allow_ad_personalization_signals: false,
        },
      })
    })
  })

  describe('queue', () => {
    it('queues events before the SDK is ready and flushes them in order', async () => {
      const mod = await loadAdapter()
      mod.trackEvent('view_open', { area: 'left', id: 'patient', trigger: 'auto' })
      mod.trackEvent('view_open', { area: 'right', id: 'medical-chat', trigger: 'auto' })
      mod.trackEvent('handoff_copy', { mode: 'reports' })
      expect(mockLogEvent).not.toHaveBeenCalled()

      await runIdleAndSettle()

      expect(mockLogEvent).toHaveBeenCalledTimes(3)
      expect(mockLogEvent.mock.calls.map((call) => call[1])).toEqual([
        'view_open',
        'view_open',
        'handoff_copy',
      ])
      expect(mockLogEvent.mock.calls[0][2]).toEqual({
        ...fixedPage,
        area: 'left',
        id: 'patient',
        trigger: 'auto',
      })
    })

    it('sends immediately once the SDK is ready', async () => {
      const mod = await loadAdapter()
      mod.trackEvent('handoff_copy', { mode: 'all' })
      await runIdleAndSettle()
      mockLogEvent.mockClear()

      mod.trackEvent('handoff_copy', { mode: 'labs' })
      expect(mockLogEvent).toHaveBeenCalledTimes(1)
    })

    it('caps the queue at 50 pending items', async () => {
      const mod = await loadAdapter()
      for (let i = 0; i < 60; i += 1) {
        mod.trackEvent('view_open', { area: 'meds', id: `id-${i}`, trigger: 'auto' })
      }
      await runIdleAndSettle()
      expect(mockLogEvent).toHaveBeenCalledTimes(50)
      expect(mockLogEvent.mock.calls[49][2]).toEqual({
        ...fixedPage,
        area: 'meds',
        id: 'other',
        trigger: 'auto',
      })
    })

    it('mints no browser id when analytics is unsupported', async () => {
      mockIsSupported.mockResolvedValueOnce(false)
      const mod = await loadAdapter()
      mod.trackEvent('handoff_copy', { mode: 'all' })
      await runIdleAndSettle()
      expect(mockSetUserProperties).not.toHaveBeenCalled()
      expect(localStorage.getItem(mod.BROWSER_ID_STORAGE_KEY)).toBeNull()
    })

    it('drops everything when analytics is unsupported in this browser', async () => {
      mockIsSupported.mockResolvedValueOnce(false)
      const mod = await loadAdapter()
      mod.trackEvent('handoff_copy', { mode: 'all' })
      await runIdleAndSettle()
      expect(mockInitializeAnalytics).not.toHaveBeenCalled()
      expect(mockLogEvent).not.toHaveBeenCalled()
    })
  })

  it('keeps hospital GA4 active without forwarding launch, browser or chart details', async () => {
    const mod = await loadAdapter()
    const previousTitle = document.title
    try {
      history.replaceState(null, '', '/app/?site=vghtpe&code=CANARY#CANARY')
      document.title = 'CANARY'
      localStorage.setItem(mod.BROWSER_ID_STORAGE_KEY, 'a'.repeat(32))
      localStorage.setItem('mediprisma.collector.browser-id.v1', 'internal')
      mod.setUserProps({ site: 'vghtpe', workstation: 'CANARY' })
      mod.trackEvent('app_launch', { site: 'vghtpe', launch_source: 'smart', workstation: 'CANARY' })
      await runIdleAndSettle()
      history.replaceState(null, '', '/app/CANARY')
      mod.trackEvent('ai_result', {
        surface: 'chat', model_id: 'CANARY', outcome: 'ok', duration_bucket: 'lt5',
        obs_count: 12345, fed_doc_count: 12345, context_tokens: 12345,
      })
      expect(mockSetUserProperties.mock.calls.map(call => call[1])).toEqual([{ site: 'vghtpe' }])
      expect(mockLogEvent.mock.calls.map(call => call.slice(1))).toEqual([
        ['app_launch', { ...fixedPage, site: 'vghtpe', launch_source: 'smart' }],
        ['ai_result', { ...fixedPage, surface: 'chat', outcome: 'ok', duration_bucket: 'lt5' }],
      ])
      expect(localStorage.getItem(mod.BROWSER_ID_STORAGE_KEY)).toBeNull()
      expect(localStorage.getItem('mediprisma.collector.browser-id.v1')).toBe('internal')
    } finally {
      history.replaceState(null, '', '/')
      document.title = previousTitle
    }
  })

  it('rejects attempts to inject page context or persistent identifiers', async () => {
    const mod = await loadAdapter()
    ;(mod.trackEvent as unknown as LooseTrack)('handoff_copy', { mode: 'labs', page_location: 'CANARY' })
    ;(mod.setUserProps as unknown as LooseProps)({ browser_id: 'CANARY' })
    await runIdleAndSettle()
    expect(mockInitializeAnalytics).not.toHaveBeenCalled()
  })

  describe('setUserProps', () => {
    it('sends the allowlisted properties', async () => {
      const mod = await loadAdapter()
      mod.setUserProps({ audience: 'medical', auth_kind: 'anon' })
      await runIdleAndSettle()
      expect(mockSetUserProperties).toHaveBeenCalledWith(expect.anything(), {
        audience: 'medical',
        auth_kind: 'anon',
      })
    })

    it('does not load the SDK for a workstation alone', async () => {
      const mod = await loadAdapter()
      mod.setUserProps({ workstation: 'OPD-3F-01' })
      await runIdleAndSettle()
      expect(mockInitializeAnalytics).not.toHaveBeenCalled()
    })

    it('drops the call when a key is not allowlisted', async () => {
      const mod = await loadAdapter()
      ;(mod.setUserProps as unknown as LooseProps)({ audience: 'medical', uid: 'abc123' })
      await runIdleAndSettle()
      expect(mockSetUserProperties.mock.calls).toEqual([])
    })

    it('drops the call when a value is over-long', async () => {
      const mod = await loadAdapter()
      ;(mod.setUserProps as unknown as LooseProps)({ app_version: 'v'.repeat(65) })
      await runIdleAndSettle()
      expect(mockSetUserProperties.mock.calls).toEqual([])
    })
  })

  describe('trigger flag', () => {
    it('returns "user" once after markUserTrigger, then "auto"', async () => {
      const mod = await loadAdapter()
      expect(mod.consumeTrigger('left')).toBe('auto')
      mod.markUserTrigger('left')
      expect(mod.consumeTrigger('left')).toBe('user')
      expect(mod.consumeTrigger('left')).toBe('auto')
    })

    it('does not let another area consume a flag marked for "left"', async () => {
      // React commits child effects first: clicking the left 報告 tab runs
      // ReportsCard's `reports` effect before LeftPanelLayout's `left` effect.
      // A shared flag would attribute the click to the child.
      const mod = await loadAdapter()
      mod.markUserTrigger('left')
      expect(mod.consumeTrigger('reports')).toBe('auto')
      expect(mod.consumeTrigger('cumulative')).toBe('auto')
      expect(mod.consumeTrigger('left')).toBe('user')
    })

    it('keeps one pending flag per area', async () => {
      const mod = await loadAdapter()
      mod.markUserTrigger('meds')
      mod.markUserTrigger('summary')
      expect(mod.consumeTrigger('summary')).toBe('user')
      expect(mod.consumeTrigger('meds')).toBe('user')
      expect(mod.consumeTrigger('meds')).toBe('auto')
    })
  })
})
