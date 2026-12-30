/**
 * @jest-environment jsdom
 */
import { render, screen } from '@testing-library/react'

import { LanguageProvider } from '@/src/application/providers/language.provider'
import { ClinicalPatientContext } from '@/src/shared/components/clinical-workspace/patient-context'

const patient = {
  resourceType: 'Patient' as const,
  id: 'internal-patient-123',
  name: [{ text: '王小明', given: ['Xiaoming'], family: 'Wang' }],
  age: 42,
  gender: 'male' as const,
}

describe('ClinicalPatientContext', () => {
  beforeEach(() => {
    localStorage.setItem('medical-note-locale', 'zh-TW')
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('shows only name, age, and gender, in the header on every width', () => {
    render(
      <LanguageProvider>
        <ClinicalPatientContext patient={patient} variant="header" />
      </LanguageProvider>,
    )

    const context = screen.getByLabelText('病人資訊 · 王小明 · 42歲 · 男性')
    expect(context).toHaveTextContent('王小明·42歲·男性')
    expect(context).not.toHaveTextContent(patient.id)
    expect(context.getAttribute('aria-label')).not.toContain(patient.id)
    // Narrow screens no longer give the patient a row of their own (#657).
    expect(context.className).not.toMatch(/max-md:hidden/)
  })

  it('shows the supplied Romanized name in the English context', async () => {
    localStorage.setItem('medical-note-locale', 'en')

    render(
      <LanguageProvider>
        <ClinicalPatientContext patient={patient} variant="header" />
      </LanguageProvider>,
    )

    const context = await screen.findByLabelText(
      'Patient Information · Xiaoming Wang · 42 years · Male',
    )
    expect(document.documentElement).toHaveAttribute('lang', 'en')
    expect(context).toHaveTextContent('Xiaoming Wang·42 years·Male')
    expect(context).not.toHaveTextContent('王小明')
  })

  it('keeps a missing birth date looking as before, without an invalid warning', () => {
    render(
      <LanguageProvider>
        <ClinicalPatientContext
          patient={{ ...patient, age: undefined, birthDate: undefined }}
          variant="header"
        />
      </LanguageProvider>,
    )

    const context = screen.getByLabelText('病人資訊 · 王小明 · 男性')
    expect(context).toHaveTextContent('王小明·男性')
    expect(context).not.toHaveTextContent('N/A')
    expect(context).not.toHaveTextContent('出生日期有誤')
  })

  it('shows N/A and an invalid-birth-date warning for an impossible birth date', () => {
    render(
      <LanguageProvider>
        <ClinicalPatientContext
          patient={{ ...patient, age: undefined, birthDate: '1990-02-31' }}
          variant="header"
        />
      </LanguageProvider>,
    )

    const context = screen.getByLabelText('病人資訊 · 王小明 · N/A · 出生日期有誤 · 男性')
    expect(context).toHaveTextContent('N/A')
    expect(screen.getByRole('status')).toHaveTextContent('出生日期有誤')
  })
})
