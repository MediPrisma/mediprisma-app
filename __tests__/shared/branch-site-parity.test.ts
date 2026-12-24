import { webcrypto } from 'node:crypto'
import {
  isVghtpeLaunchUrl,
  isVghtpeUnattendedLaunch,
  parseMedcloudLaunchContext,
  parseMedcloudLaunchOptions,
} from '@/src/application/launch/medcloud-launch-context'
import { detectSite } from '@/src/application/telemetry/launch-context'
import { intranetGatewayAvailable } from '@/src/infrastructure/ai/interceptors/intranet-fetch'
import { cdssPatientIdentity } from '@/features/clinical-decision-support/telemetry/patient-identity'

// 分院（savh、ysvh）要和本院 vghtpe 走同一套功能：同樣的網址被接受、同樣的
// 院內 AI 閘門、使用紀錄帶實際院區，而病人鍵完全不受院區影響。
const SITES = ['vghtpe', 'savh', 'ysvh'] as const
const CREDENTIAL = 'a256gcm.v1.AAECAwQFBgcICQoL.xdA13rrC_SiHbJycmQY.VPy_M14qGoZF29EY9sG1Qw'
const app = (search: string) => `https://mediprisma.tw/app/${search}`

describe.each(SITES)('院區 %s 與本院功能相同', (site) => {
  test('啟動網址', () => {
    expect(parseMedcloudLaunchOptions(app(`?medcloud2=auto&site=${site}&ws=R101`)))
      .toEqual({ auto: true, site, workstation: 'R101' })
    expect(isVghtpeLaunchUrl(app(`?site=${site}`))).toBe(true)
    expect(isVghtpeUnattendedLaunch(app(`?medcloud2=auto&site=${site}`))).toBe(true)
    expect(isVghtpeUnattendedLaunch(app(`?site=${site}`))).toBe(false)
  })

  test('擴充功能交接的院區與憑證', () => {
    expect(parseMedcloudLaunchContext({
      source: 'medcloud2-extension', type: 'MEDIPRISMA_LAUNCH_CONTEXT', version: 1,
      messageId: 'm1', site, credential: CREDENTIAL,
    })).toEqual({ messageId: 'm1', site, credential: CREDENTIAL })
  })

  test('院內 AI gateway 閘門', () => {
    const before = process.env.NEXT_PUBLIC_INTRANET_AI_ORIGIN
    process.env.NEXT_PUBLIC_INTRANET_AI_ORIGIN = 'https://intranet.invalid'
    try {
      expect(intranetGatewayAvailable(`https://mediprisma.tw/app-staging/?site=${site}`)).toBe(true)
      expect(intranetGatewayAvailable(`https://mediprisma.tw/app/?site=${site}`)).toBe(false)
    } finally {
      process.env.NEXT_PUBLIC_INTRANET_AI_ORIGIN = before
    }
  })

  test('使用紀錄帶實際院區', () => {
    window.history.replaceState(null, '', `/app/?site=${site}`)
    expect(detectSite()).toBe(site)
    window.history.replaceState(null, '', '/')
  })
})

test('未知院區代碼仍然無效', () => {
  expect(parseMedcloudLaunchOptions(app('?site=tvgh'))).toBeNull()
  expect(parseMedcloudLaunchContext({
    source: 'medcloud2-extension', type: 'MEDIPRISMA_LAUNCH_CONTEXT', version: 1,
    messageId: 'm1', site: 'tvgh', credential: CREDENTIAL,
  })).toBeNull()
})

test('病人鍵不受院區影響（本院與分院的 CDSS 歷史互通）', async () => {
  Object.defineProperty(globalThis.crypto, 'subtle', { configurable: true, value: webcrypto.subtle })
  const patient = {
    id: 'synthetic', resourceType: 'Patient' as const, name: [{ text: '測試病人' }], birthDate: '1970-01-01',
    identifier: [{ system: 'urn:oid:tw.gov.id-number', value: 'A123456789' }],
  }
  const keys = []
  for (const site of SITES) {
    window.history.replaceState(null, '', `/app/?site=${site}`)
    keys.push((await cdssPatientIdentity(patient)).patient_key_sha256)
  }
  window.history.replaceState(null, '', '/')
  expect(new Set(keys).size).toBe(1)
  // 固定值：與啟用分院前的本院輸出相同，既有資料不必搬。
  expect(keys[0]).toBe(
    (await import('node:crypto')).createHash('sha256')
      .update(JSON.stringify([1, 'vghtpe', '測試病人', '1970-01-01', 'urn:mediprisma:vghtpe-bridge:national-id', 'A123XXX789']))
      .digest('hex'),
  )
})
