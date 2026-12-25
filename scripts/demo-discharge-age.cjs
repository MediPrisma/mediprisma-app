// The demo patient's birth date is not the source patient's (see the
// anonymisation contract in build-demo-bundle.mjs), so a discharge summary
// that states the age on admission ("a 92-year-old male") can contradict the
// demo birth date. Rewrite the stated age to the one the demo birth date gives
// on that admission day. Only the exact age the source birth date implies is
// rewritten, so other numbers and other people's ages are left alone.

const DAY = /^(\d{4})-(\d{2})-(\d{2})/

function ageOn(birthDate, day) {
  const birth = DAY.exec(String(birthDate || ''))
  const on = DAY.exec(String(day || ''))
  if (!birth || !on) return null
  const hadBirthday = `${on[2]}-${on[3]}` >= `${birth[2]}-${birth[3]}`
  return Number(on[1]) - Number(birth[1]) - (hadBirthday ? 0 : 1)
}

function alignNarrativeAge(html, { sourceBirthDate, demoBirthDate, admittedOn }) {
  const sourceAge = ageOn(sourceBirthDate, admittedOn)
  const demoAge = ageOn(demoBirthDate, admittedOn)
  if (sourceAge === null || demoAge === null || sourceAge === demoAge) return html
  return html.replace(new RegExp(`\\b${sourceAge}([- ]years?[- ]old)`, 'gi'), `${demoAge}$1`)
}

module.exports = { ageOn, alignNarrativeAge }
