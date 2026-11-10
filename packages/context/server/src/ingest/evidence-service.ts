// What the HTTP layer needs for collection. It binds the database and clock so the controller stays free of both.
import type { Clock, Db, Principal } from '../runtime-types';
import { geofencesFor, type GeofenceList } from './geofences';
import { ingestEvidence, type IngestRequest, type IngestResult } from './ingest-evidence';

export interface EvidenceService {
  ingest(principal: Principal, request: IngestRequest): Promise<IngestResult>;
  geofences(principal: Principal, dataOrigin: 'emulator_live' | 'vehicle_live'): Promise<GeofenceList>;
}

export function createEvidenceService(db: Db, clock: Clock): EvidenceService {
  return {
    ingest: (principal, request) => ingestEvidence(db, principal, request, clock),
    geofences: (principal, dataOrigin) => geofencesFor(db, principal, dataOrigin, clock),
  };
}
