// Guard (#714): who "you" are on 上次門診 comes only from a doctor code: the one 北榮懷爾抓抓 hands over,
// or the clinic's own that the 門診 AI 助理 names when it frames the app. It is matched against each visit's staff code. Two review findings were this class of mistake: a
// physician filter that grouped by name, and a code trusted from a file someone picked.
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.join(__dirname, '..', '..', '..')
// The tag system's own name, matched as a quoted literal ending (not as a URL check).
const OWN_DOCTOR_SYSTEM_LITERAL = /\/CodeSystem\/own-doctor-id['"`]/

function sources(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(relative)
    return /\.(ts|tsx)$/.test(entry.name) ? [relative] : []
  })
}

const appSources = [...sources('features'), ...sources('src'), ...sources('app')]
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8')

test('上次門診 never tells physicians apart, or finds the viewer, by name', () => {
  const offenders = sources(path.join('features', 'clinical-summary', 'last-outpatient'))
    .filter((file) => /\.physician\s*[!=]==|[!=]==\s*[\w?.]+\.physician\b/.test(read(file)))
  expect({
    offenders,
    fix: '比對醫師請用 physicianKey()（篩選、分組）或 isOwnVisit()（認定本人，只比代碼），不要比較 .physician 姓名',
  }).toEqual({ offenders: [], fix: expect.any(String) })
})

test('no name-based "my name" setting comes back', () => {
  const offenders = appSources.filter((file) => /\b(clinicianName|isSameClinician|normalizeClinicianName)\b/.test(read(file)))
  expect({
    offenders,
    fix: '本人只能由懷爾抓抓或門診助理交來的醫師代碼認定（useOwnDoctorId + isOwnVisit），不要再加姓名設定或姓名比對',
  }).toEqual({ offenders: [], fix: expect.any(String) })
})

test('the doctor code is read in one place, and a picked file is stripped of it', () => {
  const readers = appSources.filter((file) => OWN_DOCTOR_SYSTEM_LITERAL.test(read(file)))
  expect({
    readers,
    fix: '醫師代碼只能在 local-bundle-capture.ts 讀取；別處要用請走 useOwnDoctorId()',
  }).toEqual({ readers: [path.join('src', 'infrastructure', 'fhir', 'services', 'local-bundle-capture.ts')], fix: expect.any(String) })
  expect({
    stripped: /if \(!options\?\.viewerHandoff\) forgetOwnDoctor\(prepared\.bundle\)/.test(read(path.join('features', 'import-bundle', 'hooks', 'useImportBundle.ts'))),
    fix: '匯入檔案時必須先 forgetOwnDoctor()，病歷自帶的代碼不採用；只有帶 data-vghtpe-viewer-handoff 的懷爾抓抓交接（viewerHandoff）才保留代碼',
  }).toEqual({ stripped: true, fix: expect.any(String) })
})
