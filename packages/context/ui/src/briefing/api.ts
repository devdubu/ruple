import { serviceQueryKey, useApiClient, useQuery } from '@ruple/platform-client';

// Follows the draft contract context-commute-briefing 0.1.0.
// 🚧 Move these types to @ruple/context-contracts when the contract is registered.

export type UnavailableReason = 'not_configured' | 'quota_exceeded' | 'no_result' | 'provider_error' | 'invalid_response';
export interface Unavailable { status: 'unavailable'; reason: UnavailableReason }
export interface CarReady {
  status: 'ok'; fetchedAt: string; source: 'tmap' | 'pleos_navigation'; basis: 'now' | 'predicted';
  durationS: number; distanceM: number; tollWon: number | null;
}
export interface TransitReady {
  status: 'ok'; fetchedAt: string; source: 'tmap'; basis: 'now';
  durationS: number; walkS: number; transfers: number; fareWon: number | null; modes: string[];
}
export interface VehicleFact {
  metric: string; area: string | null; source: 'pleos_vehicle'; status: string;
  value: number | string | null; unit: string | null; receivedAt: string; lastConfirmedAt: string | null;
}
export interface CommuteBriefing {
  asOf: string;
  dataMode: 'test' | 'real';
  surface: 'phone' | 'car';
  missingPlaces: ('home' | 'office')[];
  trip: {
    from: { placeId: string; name: string | null };
    to: { placeId: string; name: string | null };
    departure: { localTime: string; at: string; basis: 'approved' | 'pattern' } | null;
    car: CarReady | Unavailable;
    transit: TransitReady | Unavailable;
    comparison: { faster: 'car' | 'transit' | 'similar'; differenceS: number; sameTime: boolean } | null;
    habit: { usualDriveS: number | null; driveDays: number; weekdays: number; windowDays: number };
  } | null;
  vehicle: VehicleFact[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

export function decodeBriefing(value: unknown): CommuteBriefing {
  if (!isRecord(value) || !Array.isArray(value.vehicle) || !Array.isArray(value.missingPlaces) || !('trip' in value)) throw new Error('Unexpected briefing');
  return value as unknown as CommuteBriefing;
}

export function useCommuteBriefing(surface: 'phone' | 'car') {
  const api = useApiClient('context');
  return useQuery({
    queryKey: serviceQueryKey('context', 'commute-briefing', surface),
    queryFn: ({ signal }) => api.get(`/api/v1/context/commute-briefing?surface=${surface}`, decodeBriefing, { signal }),
    // Transit is limited to a few calls a day, so opening the screen again does not ask again.
    staleTime: 5 * 60_000, refetchOnWindowFocus: false,
  });
}
