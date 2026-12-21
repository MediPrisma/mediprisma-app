/**
 * @jest-environment node
 */
// Node environment: WebCrypto's subtle.digest is what browsers use here.
import { gunzipSync } from 'node:zlib'
import {
  INSTITUTION_LAB_REPORT_MAX_BODY_BYTES,
  labDataReportSubmissionKey,
  resolveInstitutionReportUrl,
  resolveLabDataReportUrl,
  submitLabDataReport,
  TEAM_LAB_REPORT_GZIP_FROM_BYTES,
  TEAM_LAB_REPORT_MAX_BODY_BYTES,
  TEAM_LAB_REPORT_MAX_INFLATED_BYTES,
  testLabDataReportConnection,
} from '@/features/lab-data-report/utils/submit-lab-data-report'

jest.mock('@/src/application/feedback/feedback-request-headers', () => ({
  getFeedbackRequestHeaders: jest.fn(() => Promise.resolve({
    'Content-Type': 'application/json',
    'x-proxy-key': 'proxy-key',
    Authorization: 'Bearer id-token',
    'X-Firebase-AppCheck': 'app-check',
  })),
  getIdTokenRequestHeaders: jest.fn(() => Promise.resolve({
    'Content-Type': 'application/json',
    Authorization: 'Bearer id-token',
  })),
}))

describe('labDataReportSubmissionKey', () => {
  it('fingerprints the exact payload, so a resend carries the same key', async () => {
    const first = await labDataReportSubmissionKey('{"rows":[1]}')
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(await labDataReportSubmissionKey('{"rows":[1]}')).toBe(first)
    expect(await labDataReportSubmissionKey('{"rows":[2]}')).not.toBe(first)
  })
})

describe('resolveLabDataReportUrl', () => {
  it('prefers the explicit URL', () => {
    expect(resolveLabDataReportUrl({
      explicit: 'http://127.0.0.1:5017/demo-mediprisma/us-central1/dev-submitLabDataReport',
      feedback: 'https://sendfeedback-abc123-uc.a.run.app',
    })).toBe('http://127.0.0.1:5017/demo-mediprisma/us-central1/dev-submitLabDataReport')
  })

  it('derives the Cloud Run URL from the feedback Function, keeping the dev- prefix', () => {
    expect(resolveLabDataReportUrl({ feedback: 'https://sendfeedback-abc123-uc.a.run.app' }))
      .toBe('https://submitlabdatareport-abc123-uc.a.run.app')
    expect(resolveLabDataReportUrl({ feedback: 'https://dev-sendfeedback-abc123-uc.a.run.app/' }))
      .toBe('https://dev-submitlabdatareport-abc123-uc.a.run.app')
  })

  it('derives cloudfunctions.net and emulator paths', () => {
    expect(resolveLabDataReportUrl({ feedback: 'https://us-central1-proj.cloudfunctions.net/sendFeedback' }))
      .toBe('https://us-central1-proj.cloudfunctions.net/submitLabDataReport')
    expect(resolveLabDataReportUrl({ feedback: 'http://127.0.0.1:5001/proj/us-central1/dev-sendFeedback' }))
      .toBe('http://127.0.0.1:5001/proj/us-central1/dev-submitLabDataReport')
  })

  it('returns null rather than guessing', () => {
    expect(resolveLabDataReportUrl({})).toBeNull()
    expect(resolveLabDataReportUrl({ feedback: '/api/feedback' })).toBeNull()
    expect(resolveLabDataReportUrl({ feedback: 'https://example.com/other' })).toBeNull()
  })
})

describe('resolveInstitutionReportUrl', () => {
  it('is off until a build names the Gateway', () => {
    expect(resolveInstitutionReportUrl(undefined)).toBeNull()
    expect(resolveInstitutionReportUrl('  ')).toBeNull()
  })

  it('takes an HTTPS endpoint, or plain HTTP on loopback only', () => {
    expect(resolveInstitutionReportUrl('https://gateway.example.test:8787/lab-reports/v1/reports'))
      .toBe('https://gateway.example.test:8787/lab-reports/v1/reports')
    expect(resolveInstitutionReportUrl('http://127.0.0.1:8787/lab-reports/v1/reports'))
      .toBe('http://127.0.0.1:8787/lab-reports/v1/reports')
    expect(resolveInstitutionReportUrl('http://gateway.example.test/lab-reports')).toBeNull()
  })

  it('refuses credentials, a query, a fragment or no URL at all', () => {
    expect(resolveInstitutionReportUrl('https://user:secret@gateway.example.test/r')).toBeNull()
    expect(resolveInstitutionReportUrl('https://gateway.example.test/r?token=x')).toBeNull()
    expect(resolveInstitutionReportUrl('https://gateway.example.test/r#x')).toBeNull()
    expect(resolveInstitutionReportUrl('gateway')).toBeNull()
  })
})

describe('sending to a destination', () => {
  const payload: any = { schemaVersion: 1, rows: [{ ref: 1 }] }
  let fetchMock: jest.SpyInstance

  const respond = (status: number, body: unknown) =>
    fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch')
  })
  afterEach(() => fetchMock.mockRestore())

  /** Runs as a browser without CompressionStream: the team gets plain JSON. */
  const withoutGzip = async (run: () => Promise<void>) => {
    const gzip = globalThis.CompressionStream
    // @ts-expect-error removed for the test
    delete globalThis.CompressionStream
    try {
      await run()
    } finally {
      globalThis.CompressionStream = gzip
    }
  }

  it('sends the team the feedback headers, and the Gateway only the ID token, without cookies or referrer', async () => {
    respond(200, { success: true, reportId: 'LDR-1' })
    expect(await submitLabDataReport(payload, { url: 'https://team.example.test/submitLabDataReport' }))
      .toEqual({ ok: true, reportId: 'LDR-1' })
    const [, team] = fetchMock.mock.calls[0]
    expect(team.headers).toEqual(expect.objectContaining({ 'X-Firebase-AppCheck': 'app-check', 'x-proxy-key': 'proxy-key' }))
    expect(team.credentials).toBeUndefined()

    respond(201, { success: true, reportId: 'GW-1' })
    expect(await submitLabDataReport(payload, { destination: 'institution', url: 'https://gateway.example.test/r' }))
      .toEqual({ ok: true, reportId: 'GW-1' })
    const [url, institution] = fetchMock.mock.calls[1]
    expect(url).toBe('https://gateway.example.test/r')
    expect(institution.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer id-token' })
    expect(institution).toEqual(expect.objectContaining({
      credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store',
    }))
    // Same body, same submission key: a resend is recognised by either side.
    expect(JSON.parse(institution.body)).toEqual(JSON.parse(team.body))
    expect(JSON.parse(institution.body).submissionKey).toMatch(/^[0-9a-f]{64}$/)
  })

  it('never contacts an institution with no Gateway set up', async () => {
    expect(await submitLabDataReport(payload, { destination: 'institution', url: null }))
      .toEqual({ ok: false, status: 'unconfigured' })
    expect(await testLabDataReportConnection('institution', { url: null }))
      .toEqual({ ok: false, status: 'unconfigured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([-1, 0, 1])('checks the institution wire body at 64 MiB with a %d-byte delta', async (delta) => {
    expect(INSTITUTION_LAB_REPORT_MAX_BODY_BYTES).toBe(64 * 1024 * 1024)
    // Use a small payload with a mocked size instead of allocating 64 MiB per case.
    const size = jest.spyOn(Blob.prototype, 'size', 'get')
      .mockReturnValue(INSTITUTION_LAB_REPORT_MAX_BODY_BYTES + delta)
    respond(201, { success: true, reportId: 'GW-boundary' })
    try {
      const before = JSON.stringify(payload)
      const result = await submitLabDataReport(payload, {
        destination: 'institution', url: 'https://gateway.example.test/r',
      })
      expect(size).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(payload)).toBe(before)
      if (delta > 0) {
        expect(result).toEqual({ ok: false, status: 413, reason: 'payload_too_large' })
        expect(fetchMock).not.toHaveBeenCalled() // No institution request or team fallback.
      } else {
        expect(result).toEqual({ ok: true, reportId: 'GW-boundary' })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
          ...payload, submissionKey: expect.stringMatching(/^[0-9a-f]{64}$/),
        })
      }
    } finally {
      size.mockRestore()
    }
  })

  it('counts real UTF-8 Chinese/emoji wire bytes, including JSON escaping and submissionKey', async () => {
    const chinese = { ...payload, description: '腫瘤🧪\n"檢驗"' }
    const size = jest.spyOn(Blob.prototype, 'size', 'get') // Real Blob encoding, no size mock.
    respond(201, { success: true, reportId: 'GW-Chinese' })
    try {
      expect(await submitLabDataReport(chinese, {
        destination: 'institution', url: 'https://gateway.example.test/r',
      })).toEqual({ ok: true, reportId: 'GW-Chinese' })
      const wire = fetchMock.mock.calls[0][1].body as string
      expect(size).toHaveBeenCalledTimes(1)
      expect(size.mock.results[0].value).toBe(Buffer.byteLength(wire, 'utf8'))
      expect(size.mock.results[0].value).toBeGreaterThan(wire.length)
      expect(JSON.parse(wire)).toEqual({
        ...chinese, submissionKey: expect.stringMatching(/^[0-9a-f]{64}$/),
      })
    } finally {
      size.mockRestore()
    }
  })

  it('rejects when submissionKey pushes an otherwise fitting institution report over the bound', async () => {
    const rawBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8')
    const realSize = Object.getOwnPropertyDescriptor(Blob.prototype, 'size')!.get!
    const size = jest.spyOn(Blob.prototype, 'size', 'get').mockImplementation(function (this: Blob) {
      return realSize.call(this) > rawBytes
        ? INSTITUTION_LAB_REPORT_MAX_BODY_BYTES + 1
        : INSTITUTION_LAB_REPORT_MAX_BODY_BYTES
    })
    try {
      expect(await submitLabDataReport(payload, {
        destination: 'institution', url: 'https://gateway.example.test/r',
      })).toEqual({ ok: false, status: 413, reason: 'payload_too_large' })
      expect(size).toHaveBeenCalledTimes(1)
      expect(fetchMock).not.toHaveBeenCalled()
    } finally {
      size.mockRestore()
    }
  })

  it('does not apply the institution size limit or change headers/body for the team', async () => {
    respond(200, { success: true, reportId: 'LDR-team' })
    expect(await submitLabDataReport(payload, { url: 'https://team.example.test/submitLabDataReport' }))
      .toEqual({ ok: true, reportId: 'LDR-team' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, request] = fetchMock.mock.calls[0]
    expect(url).toBe('https://team.example.test/submitLabDataReport')
    expect(request.headers).toEqual({
      'Content-Type': 'application/json', Authorization: 'Bearer id-token',
      'x-proxy-key': 'proxy-key', 'X-Firebase-AppCheck': 'app-check',
    })
    expect(JSON.parse(request.body)).toEqual({
      ...payload, submissionKey: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
  })

  // The team Function answers 413 past 4 MiB (screenshot not counted). The
  // sender must say so before uploading, with the Function's own sum.
  it.each([-1, 0, 1])('checks the team wire body at 4 MiB with a %d-byte delta', async (delta) => withoutGzip(async () => {
      expect(TEAM_LAB_REPORT_MAX_BODY_BYTES).toBe(4 * 1024 * 1024)
      const size = jest.spyOn(Blob.prototype, 'size', 'get')
        .mockReturnValue(TEAM_LAB_REPORT_MAX_BODY_BYTES + delta)
      respond(200, { success: true, reportId: 'LDR-boundary' })
      try {
        const result = await submitLabDataReport(payload, { url: 'https://team.example.test/submitLabDataReport' })
        if (delta > 0) {
          expect(result).toEqual({ ok: false, status: 413, reason: 'payload_too_large' })
          expect(fetchMock).not.toHaveBeenCalled()
        } else {
          expect(result).toEqual({ ok: true, reportId: 'LDR-boundary' })
          expect(fetchMock).toHaveBeenCalledTimes(1)
        }
      } finally {
        size.mockRestore()
      }
  }))

  it('sends the team an over-limit report without its raw rows, and says why', async () => withoutGzip(async () => {
      const withRaw = { ...payload, rawSource: { rows: [{ any: 'raw row' }] } } as unknown as typeof payload
      const realSize = Object.getOwnPropertyDescriptor(Blob.prototype, 'size')!.get!
      // Over the limit only while the raw rows are in the body.
      const size = jest.spyOn(Blob.prototype, 'size', 'get').mockImplementation(function (this: Blob) {
        return realSize.call(this) > rawFreeBytes ? TEAM_LAB_REPORT_MAX_BODY_BYTES + 1 : realSize.call(this)
      })
      const rawFreeBytes = Buffer.byteLength(JSON.stringify({
        ...payload, rawSourceError: 'TOO_LARGE', submissionKey: 'a'.repeat(64),
      }), 'utf8')
      respond(200, { success: true, reportId: 'LDR-trimmed' })
      try {
        expect(await submitLabDataReport(withRaw, { url: 'https://team.example.test/submitLabDataReport' }))
          .toEqual({ ok: true, reportId: 'LDR-trimmed' })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
          ...payload, rawSourceError: 'TOO_LARGE', submissionKey: expect.stringMatching(/^[0-9a-f]{64}$/),
        })
        expect(withRaw).toHaveProperty('rawSource') // The caller's payload (the institution's copy) is untouched.
      } finally {
        size.mockRestore()
      }
  }))

  it('still answers 413 when the report is over the team limit without raw rows', async () => withoutGzip(async () => {
      const withRaw = { ...payload, rawSource: { rows: [] } } as unknown as typeof payload
      const size = jest.spyOn(Blob.prototype, 'size', 'get').mockReturnValue(TEAM_LAB_REPORT_MAX_BODY_BYTES + 1)
      try {
        expect(await submitLabDataReport(withRaw, { url: 'https://team.example.test/submitLabDataReport' }))
          .toEqual({ ok: false, status: 413, reason: 'payload_too_large' })
        expect(size).toHaveBeenCalledTimes(2)
        expect(fetchMock).not.toHaveBeenCalled()
      } finally {
        size.mockRestore()
      }
  }))

  it('never trims the institution copy', async () => {
    const withRaw = { ...payload, rawSource: { rows: [] } } as unknown as typeof payload
    const size = jest.spyOn(Blob.prototype, 'size', 'get').mockReturnValue(INSTITUTION_LAB_REPORT_MAX_BODY_BYTES + 1)
    try {
      expect(await submitLabDataReport(withRaw, { destination: 'institution', url: 'https://gateway.example.test/r' }))
        .toEqual({ ok: false, status: 413, reason: 'payload_too_large' })
      expect(size).toHaveBeenCalledTimes(1)
      expect(fetchMock).not.toHaveBeenCalled()
    } finally {
      size.mockRestore()
    }
  })

  it('leaves the screenshot out of the team limit, as the Function does', async () => withoutGzip(async () => {
      const data = 'A'.repeat(1000)
      const withShot = { ...payload, screenshot: { contentType: 'image/jpeg' as const, data } }
      const size = jest.spyOn(Blob.prototype, 'size', 'get')
        .mockReturnValue(TEAM_LAB_REPORT_MAX_BODY_BYTES + data.length)
      respond(200, { success: true, reportId: 'LDR-shot' })
      try {
        expect(await submitLabDataReport(withShot, { url: 'https://team.example.test/submitLabDataReport' }))
          .toEqual({ ok: true, reportId: 'LDR-shot' })
        size.mockReturnValue(TEAM_LAB_REPORT_MAX_BODY_BYTES + data.length + 1)
        expect(await submitLabDataReport(withShot, { url: 'https://team.example.test/submitLabDataReport' }))
          .toEqual({ ok: false, status: 413, reason: 'payload_too_large' })
        expect(fetchMock).toHaveBeenCalledTimes(1)
      } finally {
        size.mockRestore()
      }
  }))

  const gunzipped = (body: string): unknown => {
    const { gzipReport, ...rest } = JSON.parse(body)
    expect(rest).toEqual({})
    return JSON.parse(gunzipSync(Buffer.from(gzipReport, 'base64')).toString('utf8'))
  }

  it('gzips a large team report into one gzipReport field, and never the institution copy', async () => {
    const large = { ...payload, rows: Array.from({ length: 6000 }, (_, ref) => ({ ref, display: '血紅素 Hemoglobin' })) }
    const plainBytes = Buffer.byteLength(JSON.stringify(large), 'utf8')
    expect(plainBytes).toBeGreaterThan(TEAM_LAB_REPORT_GZIP_FROM_BYTES)
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ success: true, reportId: 'LDR-gz' }), { status: 200 }))
    expect(await submitLabDataReport(large, { url: 'https://team.example.test/submitLabDataReport' }))
      .toEqual({ ok: true, reportId: 'LDR-gz' })
    expect(await submitLabDataReport(large, { destination: 'institution', url: 'https://gateway.example.test/r' }))
      .toEqual({ ok: true, reportId: 'LDR-gz' })
    const [team, institution] = fetchMock.mock.calls.map(([, init]) => init.body as string)
    expect(team.length).toBeLessThan(plainBytes / 4)
    expect(gunzipped(team)).toEqual({ ...large, submissionKey: expect.stringMatching(/^[0-9a-f]{64}$/) })
    expect(JSON.parse(institution)).toEqual({ ...large, submissionKey: expect.stringMatching(/^[0-9a-f]{64}$/) })
  })

  it.each([-1, 0, 1])('checks the gzipped team report at 8 MiB inflated with a %d-byte delta', async (delta) => {
    expect(TEAM_LAB_REPORT_MAX_INFLATED_BYTES).toBe(8 * 1024 * 1024)
    const size = jest.spyOn(Blob.prototype, 'size', 'get')
      .mockReturnValue(TEAM_LAB_REPORT_MAX_INFLATED_BYTES + delta)
    respond(200, { success: true, reportId: 'LDR-inflated' })
    try {
      const result = await submitLabDataReport(payload, { url: 'https://team.example.test/submitLabDataReport' })
      if (delta > 0) {
        expect(result).toEqual({ ok: false, status: 413, reason: 'payload_too_large' })
        expect(fetchMock).not.toHaveBeenCalled()
      } else {
        expect(result).toEqual({ ok: true, reportId: 'LDR-inflated' })
        expect(gunzipped(fetchMock.mock.calls[0][1].body)).toMatchObject(payload)
      }
    } finally {
      size.mockRestore()
    }
  })

  it('resends plain JSON when a Function from before gzipReport answers 400', async () => {
    const size = jest.spyOn(Blob.prototype, 'size', 'get').mockReturnValue(TEAM_LAB_REPORT_GZIP_FROM_BYTES + 1)
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: false, reason: 'gzipReport: unknown field' }), { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, reportId: 'LDR-plain' }), { status: 200 }))
    try {
      expect(await submitLabDataReport(payload, { url: 'https://team.example.test/submitLabDataReport' }))
        .toEqual({ ok: true, reportId: 'LDR-plain' })
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toHaveProperty('gzipReport')
      expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject(payload)
    } finally {
      size.mockRestore()
    }
  })

  it('trims the raw rows for a Function from before gzipReport when the report only fits gzipped', async () => {
    const withRaw = { ...payload, rawSource: { rows: [{ any: 'raw row' }] } } as unknown as typeof payload
    const realSize = Object.getOwnPropertyDescriptor(Blob.prototype, 'size')!.get!
    const trimmedBytes = Buffer.byteLength(JSON.stringify({
      ...payload, rawSourceError: 'TOO_LARGE', submissionKey: 'a'.repeat(64),
    }), 'utf8')
    // With its raw rows the report is past 4 MiB but within 8 MiB inflated.
    const size = jest.spyOn(Blob.prototype, 'size', 'get').mockImplementation(function (this: Blob) {
      return realSize.call(this) > trimmedBytes ? TEAM_LAB_REPORT_MAX_BODY_BYTES + 1 : realSize.call(this)
    })
    fetchMock.mockImplementation(async (_url: unknown, init: { body: string }) => 'gzipReport' in JSON.parse(init.body)
      ? new Response(JSON.stringify({ success: false }), { status: 400 })
      : new Response(JSON.stringify({ success: true, reportId: 'LDR-old' }), { status: 200 }))
    try {
      expect(await submitLabDataReport(withRaw, { url: 'https://team.example.test/submitLabDataReport' }))
        .toEqual({ ok: true, reportId: 'LDR-old' })
      const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))
      expect(bodies).toHaveLength(2)
      expect(bodies[0]).toHaveProperty('gzipReport')
      expect(bodies[1]).toEqual({
        ...payload, rawSourceError: 'TOO_LARGE', submissionKey: expect.stringMatching(/^[0-9a-f]{64}$/),
      })
    } finally {
      size.mockRestore()
    }
  })

  it('tests a connection with the flag alone, and needs the answer to say so', async () => {
    respond(200, { success: true, connectionTest: true })
    expect(await testLabDataReportConnection('team', { url: 'https://team.example.test/submitLabDataReport' }))
      .toEqual({ ok: true })
    expect(fetchMock.mock.calls[0][1].body).toBe('{"connectionTest":true}')

    // A Function from before the test mode reads the flag as a bad report.
    respond(400, { success: false, error: 'Invalid report', reason: 'schemaVersion: unsupported' })
    expect(await testLabDataReportConnection('team', { url: 'https://team.example.test/submitLabDataReport' }))
      .toEqual({ ok: false, status: 400, reason: 'schemaVersion: unsupported' })

    respond(200, { success: true, reportId: 'LDR-1' })
    expect(await testLabDataReportConnection('institution', { url: 'https://gateway.example.test/r' }))
      .toEqual({ ok: false, status: 200, reason: undefined })
  })

  it('turns an answer of the wrong shape into a failure, never a throw', async () => {
    const gateway = { destination: 'institution' as const, url: 'https://gateway.example.test/r' }
    for (const body of [null, [], 'stored', 7, { success: true, reportId: 7 }, { success: 'true', reportId: 'GW-1' }]) {
      respond(200, body)
      await expect(submitLabDataReport(payload, gateway)).resolves.toEqual(expect.objectContaining({ ok: false, status: 200 }))
      await expect(testLabDataReportConnection('institution', { url: gateway.url })).resolves.toEqual(expect.objectContaining({ ok: false, status: 200 }))
    }
    // A reason that is not text is dropped: the failure message reads it as text.
    respond(400, { success: false, reason: 42 })
    expect(await submitLabDataReport(payload, gateway)).toEqual({ ok: false, status: 400 })
  })

  it('reports an unreachable destination as a network failure', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await testLabDataReportConnection('institution', { url: 'https://gateway.example.test/r' }))
      .toEqual({ ok: false, status: 'network' })
  })
})

describe('the 回報 screenshot', () => {
  it('travels in the body and is covered by the submission key', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ success: true, reportId: 'LDR-1' }), { status: 200 }))
    const base: any = { schemaVersion: 1, rows: [{ ref: 1 }] }
    const screenshot = { contentType: 'image/jpeg', data: '/9j/SYNTHETIC' }
    await submitLabDataReport(base, { url: 'https://team.example.test/r' })
    await submitLabDataReport({ ...base, screenshot }, { url: 'https://team.example.test/r' })
    const [without, withShot] = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
    fetchMock.mockRestore()
    expect(without).not.toHaveProperty('screenshot')
    expect(withShot.screenshot).toEqual(screenshot)
    expect(withShot.submissionKey).not.toBe(without.submissionKey)
  })
})
