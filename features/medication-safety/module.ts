import type { RightPanelFeatureConfig } from '@/src/shared/config/right-panel-registry'
import { MEDICATION_SAFETY_FEATURE_ID } from './useMedicationSafetyTab'
import { useMedicationSafetyTabState } from './tab-state'

export const MEDICATION_SAFETY_MODULE = {
  rightPanel: {
    // 安全: the clinic assistant's AI reminders and the hospital
    // drug-interaction check. Its tab state hides it when the patient has
    // neither (no reminders, and no service in this build or away from the
    // hospital).
    id: MEDICATION_SAFETY_FEATURE_ID,
    name: 'Medication Safety',
    tabLabel: 'medicationSafety',
    order: 5.5,
    enabled: true,
    audiences: ['medical'],
    useTabState: useMedicationSafetyTabState,
  } satisfies RightPanelFeatureConfig,
}
