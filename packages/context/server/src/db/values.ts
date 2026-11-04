// Allowed values for text columns guarded by CHECK constraints.
// Source: Share/db/rules.md (track A DB design draft, 2026-11-03). Adding a value requires a migration.

export const dataModes = ['test', 'real'] as const;
export const dataOrigins = ['synthetic_seed', 'emulator_live', 'vehicle_live', 'user_input', 'external_api'] as const;
/** Origins that may only be stored as test data. */
export const testOnlyOrigins = ['synthetic_seed', 'emulator_live'] as const;
// 🚧 Usage scope values are not decided yet; these two are placeholders from the design draft.
export const usageScopes = ['allowed', 'not_allowed'] as const;

export const placeListCategories = ['HOME', 'OFFICE', 'EV_CHARGING_STATION', 'DEFAULT'] as const;

export const evidenceKinds = [
  'bookmark_list', 'recent_destination_list', 'current_destination', 'visit',
  'vehicle_state', 'user_declaration', 'user_feedback',
] as const;
export const evidenceSources = ['navihelper', 'vehicle', 'fused_location', 'user'] as const;
export const evidenceBases = ['observed', 'registered', 'user_confirmed', 'inferred'] as const;
export const evidenceStatuses = ['present', 'confirmed_absent', 'fetch_failed', 'unsupported'] as const;

export const visitKinds = ['geofence_enter', 'geofence_exit', 'nav_arrival'] as const;
export const placeLinks = ['direct', 'inferred', 'none'] as const;

// commute_departure is added for the commute slice (weekday departure time pattern).
export const patternKinds = ['visit_cycle', 'daily_distance', 'commute_departure'] as const;
export const stateTargets = ['engine_oil'] as const;

export const proposalTypes = ['movement', 'state'] as const;
export const proposalStatuses = ['proposed', 'approved', 'rejected', 'superseded', 'withdrawn'] as const;
export const proposalEvidenceRoles = ['primary', 'supporting'] as const;
export const proposalResponses = ['approved', 'approved_modified', 'rejected', 'postponed'] as const;
export const approvalStates = ['pending', 'succeeded', 'failed', 'conflict', 'unknown'] as const;
/** Outcome of one evidence ingest event (contracts/drafts/context-evidence-ingest). */
export const ingestResults = ['created', 'unchanged'] as const;
