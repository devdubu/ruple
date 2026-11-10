// Allowed values for text columns guarded by CHECK constraints.
// Sources: Share/db/rules.md (track A DB design draft, 2026-11-03) and the track A core DB design v0.1 (Vault, 2026-11-05).
// Adding a value requires a migration.

export const dataModes = ['test', 'real'] as const;
export const dataOrigins = ['synthetic_seed', 'emulator_live', 'vehicle_live', 'user_input', 'external_api'] as const;
/** Origins that may only be stored as test data. */
export const testOnlyOrigins = ['synthetic_seed', 'emulator_live'] as const;
// 🚧 Usage scope values are not decided yet; these two are placeholders from the design draft.
export const usageScopes = ['allowed', 'not_allowed'] as const;

// ── Places ──────────────────────────────────────────────────────────────

/** How track A first learned the place: bookmark, navigation destination, visit only, or user entry. */
export const placeSources = ['registered', 'intended', 'observed', 'user'] as const;
/** Place category (design D14). Medical and religious places are sensitive by default (D13). */
export const placeCategories = [
  'home', 'office', 'maintenance', 'fuel_charge', 'mart', 'school', 'family', 'medical', 'religious', 'other',
] as const;
/** A category the user set always wins over rule or AI classification. */
export const categorySources = ['rule', 'ai', 'user'] as const;

// ── Evidence ────────────────────────────────────────────────────────────

/** SDK list categories. Bookmarks use all four; recent destinations carry no category (M4). */
export const placeListCategories = ['HOME', 'OFFICE', 'EV_CHARGING_STATION', 'DEFAULT'] as const;

export const evidenceKinds = [
  'bookmark_list', 'recent_destination_list', 'current_destination', 'visit',
  'vehicle_state', 'user_declaration', 'user_feedback',
] as const;
export const evidenceSources = ['navihelper', 'vehicle', 'fused_location', 'user', 'automation'] as const;
// intended: the user chose the destination in the navigation app; it says where they meant to go, not that they went.
export const evidenceBases = ['observed', 'registered', 'user_confirmed', 'inferred', 'intended'] as const;
export const evidenceStatuses = ['present', 'confirmed_absent', 'fetch_failed', 'unsupported'] as const;

// nav_arrival stays listed but judgment does not rely on it (never received in the 2026-11-02 measurement).
export const visitKinds = ['geofence_enter', 'geofence_exit', 'nav_arrival'] as const;
export const placeLinks = ['direct', 'inferred', 'none'] as const;

/** Navigation intent events. onDestinationChanged never arrived in the measurement, so it is not listed. */
export const destinationIntentEvents = ['route_started', 'route_cancelled', 'destination_read'] as const;

/** Vehicle metrics (Share/db/rules.md). The 1st prototype uses only odometer_km. */
export const vehicleMetrics = [
  'odometer_km', 'range_remaining_m', 'ev_soc_percent', 'gear', 'brake_pedal', 'door_lock', 'window_position',
  'hvac_power', 'cabin_temperature_c', 'fuel_percent', 'engine_oil_level', 'washer_fluid_low',
] as const;

export const declarationKeys = [
  'engine_kind', 'last_engine_oil_change_date', 'last_engine_oil_change_odometer',
  'engine_oil_change_interval_km', 'engine_oil_change_interval_months',
  // Core design additions: an interval the user chose, and the item serviced at a maintenance visit.
  'visit_interval_days', 'maintenance_item_done',
  // Added for the place check card: the user's answer about what kind of place this is.
  'place_category_confirmed',
] as const;
/** value_text of a maintenance_item_done declaration. */
export const maintenanceItemAnswers = ['engine_oil', 'tire', 'other', 'unknown'] as const;

/** What track B reports about an approved routine. */
export const routineReactions = [
  'routine_deleted', 'routine_disabled', 'routine_enabled', 'execution_skipped', 'alert_snoozed',
  'execution_succeeded', 'execution_failed', 'execution_unconfirmed', 'execution_expired',
] as const;
/** proposal_released: the user lifts a hold on a proposal they turned down. */
export const feedbackKinds = ['viewed', 'completed', 'visit_confirmed', 'resolved_observed', 'proposal_released', ...routineReactions] as const;
export const feedbackTargetKinds = ['proposal', 'routine', 'execution', 'place', 'place_visit'] as const;

// ── Visits ──────────────────────────────────────────────────────────────

export const visitTimePrecisions = ['exact', 'approximate'] as const;
/** certain: entered the zone after starting navigation to it. observed: zone entry only. */
export const visitStrengths = ['certain', 'observed'] as const;
/** Why an observation is linked to a visit. merged: a weaker observation folded into the visit (30-minute rule). */
export const placeVisitEvidenceRoles = ['arrival', 'departure', 'intent', 'merged'] as const;

// ── Patterns and proposals ─────────────────────────────────────────────

// visit_cycle is the accumulation (long-cycle visit) pattern. commute_departure is the weekday departure pattern.
export const patternKinds = ['visit_cycle', 'daily_distance', 'commute_departure'] as const;
export const stateTargets = ['engine_oil'] as const;

export const proposalTypes = ['movement', 'state'] as const;
export const routineKinds = ['commute', 'accumulation', 'maintenance'] as const;
/** Commute: timed, confirm. Accumulation and maintenance: ask, propose, adjust, continue (design D6). */
export const proposalModes = ['timed', 'confirm', 'ask', 'propose', 'adjust', 'continue'] as const;
export const confidenceLevels = ['frequent', 'sometimes'] as const;
export const explanationSources = ['template', 'ai'] as const;
export const proposalStatuses = ['proposed', 'approved', 'rejected', 'superseded', 'withdrawn'] as const;
export const proposalEvidenceRoles = ['primary', 'supporting'] as const;
/** postponed: not this time (hidden for 30 days). rejected: do not show again (M7). */
export const proposalResponses = ['approved', 'approved_modified', 'rejected', 'postponed'] as const;
export const approvalStates = ['pending', 'succeeded', 'failed', 'conflict', 'unknown'] as const;
/** Outcome of one evidence ingest event (contracts/drafts/context-evidence-ingest). */
export const ingestResults = ['created', 'unchanged'] as const;

/** Why proposals of one kind and place are held back (design v0.1 D2). */
export const tuningReasons = ['rejected', 'rejected_twice', 'postponed_twice', 'routine_deleted', 'routine_disabled'] as const;
export const tuningAdjustments = ['repeated_skips', 'repeated_snoozes'] as const;

// ── After approval ──────────────────────────────────────────────────────

export const baselineItems = ['visit', 'engine_oil', 'tire', 'other'] as const;
/** official: published maintenance guideline. user: interval the user chose. history: the user's own visit record. */
export const thresholdSources = ['official', 'user', 'history'] as const;
/** dormant: more than twice the threshold has passed without a visit. */
export const baselineStates = ['active', 'dormant'] as const;

// ── External APIs ───────────────────────────────────────────────────────

export const externalProviders = ['tmap'] as const;
export const externalOperations = ['car_route', 'car_prediction', 'transit_route', 'place_search'] as const;
export const externalOutcomes = ['ok', 'unavailable'] as const;

// ── Delivery to track B ─────────────────────────────────────────────────

export const outboxEventTypes = ['routine_approval_requested', 'baseline_updated', 'routine_adjustment_requested'] as const;
export const outboxTargets = ['automation'] as const;
export const outboxStatuses = ['pending', 'sending', 'delivered', 'failed', 'dead'] as const;
