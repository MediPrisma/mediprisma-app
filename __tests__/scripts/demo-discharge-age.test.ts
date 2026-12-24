// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ageOn, alignNarrativeAge } = require('../../scripts/demo-discharge-age.cjs') as {
  ageOn: (birthDate: string, day: string) => number | null
  alignNarrativeAge: (html: string, dates: { sourceBirthDate?: string; demoBirthDate?: string; admittedOn?: string }) => string
}

describe('demo discharge summary age', () => {
  it('counts the birthday on the admission day itself', () => {
    expect(ageOn('1932-01-15', '2025-01-14')).toBe(92)
    expect(ageOn('1932-01-15', '2025-01-15T00:00:00+08:00')).toBe(93)
    expect(ageOn('1932-XX-XX', '2025-01-15')).toBeNull()
  })

  it('rewrites both spellings of the stated age to the demo birth date age', () => {
    const html = '<p>This is a 92-year-old male. The 92 years old patient, SBP 92, his 60-year-old son.</p>'
    expect(alignNarrativeAge(html, { sourceBirthDate: '1932-10-15', demoBirthDate: '1932-01-15', admittedOn: '2025-05-18T00:00:00+08:00' }))
      .toBe('<p>This is a 93-year-old male. The 93 years old patient, SBP 92, his 60-year-old son.</p>')
  })

  it('leaves the text alone when the ages agree or a date is unusable', () => {
    const html = 'a 92-year-old male'
    expect(alignNarrativeAge(html, { sourceBirthDate: '1932-01-20', demoBirthDate: '1932-01-15', admittedOn: '2025-05-18' })).toBe(html)
    expect(alignNarrativeAge(html, { sourceBirthDate: '1932-XX-XX', demoBirthDate: '1932-01-15', admittedOn: '2025-05-18' })).toBe(html)
    expect(alignNarrativeAge(html, { sourceBirthDate: '1932-10-15', demoBirthDate: '1932-01-15' })).toBe(html)
  })
})
