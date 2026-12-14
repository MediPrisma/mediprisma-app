import {
  classifyIntranetFetch,
  isHospitalTvghbrainBaseUrl,
  observeIntranetFetch,
  onIntranetConnectionOutcome,
} from '@/src/shared/utils/intranet-connection'

const response = (status: number) => ({ ok: status >= 200 && status < 300, status }) as Response
const aborted = (reason?: unknown) => { const c = new AbortController(); c.abort(reason); return c.signal }
const timeout = () => new DOMException('Request timed out', 'TimeoutError')

describe('院內 AI 連線結果分類', () => {
  test('有回應：成功是 ok，401、429、5xx 都是 error（不引導改用 Gemini）', () => {
    expect(classifyIntranetFetch({ response: response(200) })).toBe('ok')
    for (const status of [400, 401, 403, 429, 500, 502, 503]) {
      expect(classifyIntranetFetch({ response: response(status) })).toBe('error')
    }
  })

  test('連不上或逾時是 unreachable', () => {
    expect(classifyIntranetFetch({ error: new TypeError('Failed to fetch') })).toBe('unreachable')
    expect(classifyIntranetFetch({ error: new TypeError('Load failed') })).toBe('unreachable')
    expect(classifyIntranetFetch({ error: timeout() })).toBe('unreachable')
    expect(classifyIntranetFetch({ error: timeout() }, aborted(timeout()))).toBe('unreachable')
  })

  test('使用者取消、換病人等主動中止不算連線結果', () => {
    expect(classifyIntranetFetch({ error: new DOMException('aborted', 'AbortError') }, aborted())).toBeNull()
    expect(classifyIntranetFetch({ error: new DOMException('aborted', 'AbortError') })).toBeNull()
    expect(classifyIntranetFetch({ error: new Error('請先登入') })).toBeNull()
  })

  test('observeIntranetFetch 照常回傳或丟出，並回報結果', async () => {
    const seen: string[] = []
    const stop = onIntranetConnectionOutcome((outcome) => seen.push(outcome))
    const ok = observeIntranetFetch(async () => response(200))
    const down = observeIntranetFetch(async () => { throw new TypeError('Failed to fetch') })
    const quota = observeIntranetFetch(async () => response(429))
    expect((await ok('https://x/v1')).status).toBe(200)
    await expect(down('https://x/v1')).rejects.toThrow('Failed to fetch')
    expect((await quota('https://x/v1')).status).toBe(429)
    stop()
    expect(seen).toEqual(['ok', 'unreachable', 'error'])
  })

  test('只認北榮 tvghbrain 直連端點', () => {
    expect(isHospitalTvghbrainBaseUrl('https://whisper.vghtpe.gov.tw:30001/v1')).toBe(true)
    expect(isHospitalTvghbrainBaseUrl('https://whisper.vghtpe.gov.tw/v1')).toBe(false)
    expect(isHospitalTvghbrainBaseUrl('https://api.openai.com/v1')).toBe(false)
    expect(isHospitalTvghbrainBaseUrl('not a url')).toBe(false)
  })
})
