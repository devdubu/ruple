import { serviceQueryKey, useApiClient, useMutation, useQuery, useQueryClient } from '@ruple/platform-client';

// Follows the draft contract context-learned-places 0.1.0.
// 🚧 Move these types to @ruple/context-contracts when the contract is registered.

export interface PlaceHold { proposalId: string; routineKind: string; reason: string; until: string | null }
export interface LearnedPlace {
  placeId: string;
  name: string | null;
  address: string | null;
  category?: string | null;
  source: string;
  learningExcluded: boolean;
  visitCount: number;
  lastVisitAt: string | null;
  holds: PlaceHold[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

export function decodePlaces(value: unknown): LearnedPlace[] {
  if (!isRecord(value) || !Array.isArray(value.places)) throw new Error('Unexpected place list');
  return value.places.map((place) => {
    if (!isRecord(place) || typeof place.placeId !== 'string' || !Array.isArray(place.holds)) throw new Error('Unexpected place');
    return place as unknown as LearnedPlace;
  });
}
const accepted = (value: unknown) => {
  if (!isRecord(value)) throw new Error('Unexpected result');
  return value;
};

const placesKey = serviceQueryKey('context', 'places');
const proposalsKey = serviceQueryKey('context', 'proposals');

export function useLearnedPlaces() {
  const api = useApiClient('context');
  return useQuery({ queryKey: placesKey, queryFn: ({ signal }) => api.get('/api/v1/context/places', decodePlaces, { signal }) });
}

export function usePlaceAction() {
  const api = useApiClient('context');
  const queries = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api.request(path, accepted, { method: 'POST', body }),
    onSettled: async () => {
      await Promise.all([queries.invalidateQueries({ queryKey: placesKey }), queries.invalidateQueries({ queryKey: proposalsKey })]);
    },
  });
}
