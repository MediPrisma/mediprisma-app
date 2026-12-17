// 守衛（#773）：院區代碼只寫在院區清單。加一個分院只要在
// src/shared/constants/sites.constants.ts 加一筆；其他地方出現 'vghtpe'、
// 'savh'、'ysvh' 這類字面值，加分院時就會漏改。
import fs from 'node:fs'
import path from 'node:path'
import { SITES, SITE_CODES } from '@/src/shared/constants/sites.constants'
import { collectorSiteSchema } from '@/src/shared/contracts/collector-event'
import { cdssGatewaySaveSchema } from '@/src/shared/contracts/cdss-gateway-event'

const ROOT = path.join(__dirname, '..', '..')

function sources(dir: string): string[] {
  const absolute = path.join(ROOT, dir)
  if (!fs.existsSync(absolute)) return []
  return fs.readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(relative)
    return /\.(ts|tsx|js|mjs)$/.test(entry.name) ? [relative] : []
  })
}

const posix = (file: string) => file.split(path.sep).join('/')

/** 整個字串就是院區代碼的字面值（'vghtpe'、"savh"、`ysvh`）。網址、資料來源標籤等含代碼的長字串不算。 */
const SITE_LITERAL = new RegExp(`(['"\`])(${SITES.map((site) => site.code).join('|')})\\1`)

// 可以寫院區代碼字面值的檔案，每一個都要有理由。
const ALLOWED: Record<string, string> = {
  'src/shared/constants/sites.constants.ts': '院區清單本身',
  'features/clinical-decision-support/telemetry/patient-identity.ts':
    '病人鍵的固定字串：改了同一位病人的鍵就變，CDSS 歷史會斷（計劃「不跟著 site 泛化」）',
  'features/clinical-summary/proms/proms-api.ts':
    'PROMs 以北榮病歷號查詢，site 是病歷號所屬的院；只在 /app-hmc，這次不動',
}

const appSources = ['src', 'features', 'app', 'components', 'lib'].flatMap(sources).map(posix)

test('院區代碼的字面值只出現在院區清單', () => {
  const offenders = appSources
    .filter((file) => !(file in ALLOWED))
    .filter((file) => SITE_LITERAL.test(fs.readFileSync(path.join(ROOT, file), 'utf8')))
  expect({
    offenders,
    fix: '改讀院區清單：網址的院區用 src/shared/utils/launch-site.ts（currentLaunchSite、launchSiteFromSearchParams），代碼與型別用 src/shared/constants/sites.constants.ts（SiteCode、SITE_CODES、siteCodeOf）。端點網址、資料來源標籤、病人鍵這類不是「院區」的 vghtpe，寫成較長的名稱或列進本測試的 ALLOWED 並寫理由。',
  }).toEqual({ offenders: [], fix: expect.any(String) })
})

test('允許清單裡的檔案都還在、也都還需要', () => {
  const stale = Object.keys(ALLOWED).filter((file) =>
    !fs.existsSync(path.join(ROOT, file)) || !SITE_LITERAL.test(fs.readFileSync(path.join(ROOT, file), 'utf8')))
  expect({ stale, fix: '這些檔案已經沒有院區代碼字面值，從 ALLOWED 移除' }).toEqual({ stale: [], fix: expect.any(String) })
})

test('守衛抓得到新的字面比對', () => {
  expect(SITE_LITERAL.test("if (site === 'vghtpe') {}")).toBe(true)
  expect(SITE_LITERAL.test('const s = "savh"')).toBe(true)
  expect(SITE_LITERAL.test("source: 'vghtpe-outpatient-supplement'")).toBe(false)
  expect(SITE_LITERAL.test("'https://mediprisma.tw/app/?site=vghtpe'")).toBe(false)
})

test('院區清單的代碼都符合合約的格式', () => {
  // 合約只檢查格式（#773），清單只在 app；清單加了不合格式的代碼，後端會整筆拒收。
  const rejected = SITE_CODES.filter((code) =>
    !collectorSiteSchema.safeParse(code).success || !cdssGatewaySaveSchema.shape.site.safeParse(code).success)
  expect({
    rejected,
    fix: '院區代碼要是小寫英文開頭、2–32 字的小寫英數或連字號（^[a-z][a-z0-9-]{1,31}$）；改代碼，不要放寬合約',
  }).toEqual({ rejected: [], fix: expect.any(String) })
})
