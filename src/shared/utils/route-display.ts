// SNOMED CT route-of-administration display map. Moved to @mediprisma/clinical-data
// (src/medication/route-display.ts): the interaction check reads the medical abbreviation, so 醫析 and the
// outpatient assistant build it alike (mediprisma-ai-assistant#435).
export { SCT_ROUTE_LABELS, routeDisplayText, routeAbbr, type RouteDisplayOptions } from '@mediprisma/clinical-data'
