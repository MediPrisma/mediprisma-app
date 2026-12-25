import {
  buildSmartAuthorizeConfig,
  buildSmartScopes,
  fetchSmartScopesSupported,
  resolvePatientDataScopes,
} from '@/src/infrastructure/fhir/client/smart-launch-config'

describe('SMART launch configuration', () => {
  it('requests EHR launch context with SMART v2 read/search permissions', () => {
    expect(buildSmartScopes('ehr-launch-token')).toBe(
      'launch openid fhirUser patient/*.rs online_access',
    )
  })

  it('requests patient selection for a standalone launch', () => {
    expect(buildSmartScopes()).toBe(
      'launch/patient openid fhirUser patient/*.rs online_access',
    )
  })

  it('requires PKCE and omits an absent EHR launch token', () => {
    const config = buildSmartAuthorizeConfig({
      clientId: ' client-id ',
      redirectUri: 'https://viewer.example/smart/callback',
      iss: 'https://ehr.example/fhir',
    })

    expect(config).toMatchObject({
      clientId: 'client-id',
      scope: 'launch/patient openid fhirUser patient/*.rs online_access',
      pkceMode: 'required',
      completeInTarget: true,
    })
    expect(config).not.toHaveProperty('launch')
  })

  describe('servers without the patient wildcard scope', () => {
    it('keeps the wildcard when the server lists it or lists nothing', () => {
      expect(resolvePatientDataScopes()).toEqual(['patient/*.rs'])
      expect(resolvePatientDataScopes([])).toEqual(['patient/*.rs'])
      expect(resolvePatientDataScopes(['openid', 'patient/*.rs'])).toEqual(['patient/*.rs'])
      expect(resolvePatientDataScopes(['openid', 'fhirUser'])).toEqual(['patient/*.rs'])
    })

    it('asks for each offered resource, preferring v2 over v1', () => {
      const scopes = resolvePatientDataScopes([
        'openid',
        'patient/Patient.rs',
        'patient/Patient.read',
        'patient/Observation.rs',
        'patient/Condition.read',
        'patient/Appointment.rs',
        'user/MedicationRequest.rs',
      ])
      expect(scopes).toEqual(['patient/Patient.rs', 'patient/Condition.read', 'patient/Observation.rs'])
    })

    it('prefers listed per-resource scopes over the v1 wildcard', () => {
      expect(buildSmartScopes('launch', ['patient/*.read', 'patient/Patient.rs', 'patient/Observation.read']))
        .toBe('launch openid fhirUser patient/Patient.rs patient/Observation.read online_access')
    })

    it('uses the v1 wildcard only when it is the one data scope listed', () => {
      expect(resolvePatientDataScopes(['openid', 'patient/*.read'])).toEqual(['patient/*.read'])
    })

    it('builds an EHR launch scope string the server accepts', () => {
      expect(buildSmartScopes('token', ['patient/Patient.rs', 'patient/Observation.rs'])).toBe(
        'launch openid fhirUser patient/Patient.rs patient/Observation.rs online_access',
      )
    })

    it('reads scopes_supported from SMART discovery and tolerates failures', async () => {
      const ok = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ scopes_supported: ['openid', 'patient/Patient.rs', 7] }),
      })
      await expect(fetchSmartScopesSupported('https://ehr.example/fhir/', ok as unknown as typeof fetch))
        .resolves.toEqual(['openid', 'patient/Patient.rs'])
      expect(ok).toHaveBeenCalledWith(
        'https://ehr.example/fhir/.well-known/smart-configuration',
        expect.anything(),
      )

      const notFound = jest.fn().mockResolvedValue({ ok: false })
      await expect(fetchSmartScopesSupported('https://ehr.example/fhir', notFound as unknown as typeof fetch))
        .resolves.toBeUndefined()
      const offline = jest.fn().mockRejectedValue(new Error('offline'))
      await expect(fetchSmartScopesSupported('https://ehr.example/fhir', offline as unknown as typeof fetch))
        .resolves.toBeUndefined()
    })
  })
})
