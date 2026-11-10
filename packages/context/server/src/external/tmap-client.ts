// TMAP car route, transit route and place search. Called only when a user opens a screen.
// A missing key or a failed call answers "unavailable"; a made-up value is never returned.
// Requests carry user coordinates, so neither requests nor responses are logged here.

export type Fetch = (url: URL, init: RequestInit) => Promise<Response>;

const BASE_URL = 'https://apis.openapi.sk.com';
const TIMEOUT_MS = 5_000;

export interface Point { latitude: number; longitude: number }

export type UnavailableReason = 'not_configured' | 'quota_exceeded' | 'no_result' | 'provider_error' | 'invalid_response';
export interface Unavailable { status: 'unavailable'; reason: UnavailableReason }
export type Answer<T> = ({ status: 'ok' } & T) | Unavailable;

export interface CarRoute { durationS: number; distanceM: number; tollWon: number | null }
export interface TransitRoute { durationS: number; walkS: number; transfers: number; fareWon: number | null; modes: string[] }
export interface PlaceMatch {
  poiId: string; name: string; latitude: number; longitude: number;
  categories: { upper: string | null; middle: string | null; lower: string | null };
}

export interface RouteProvider {
  carRoute(from: Point, to: Point, departAt?: Date): Promise<Answer<CarRoute>>;
  transitRoute(from: Point, to: Point): Promise<Answer<TransitRoute>>;
  searchPlaces(keyword: string): Promise<Answer<{ places: PlaceMatch[] }>>;
}

const unavailable = (reason: UnavailableReason): Unavailable => ({ status: 'unavailable', reason });
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const textOrNull = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? value as Record<string, unknown> : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Formats a time as TMAP expects for future departures: Korea time with its offset. */
function koreaTime(at: Date) {
  const shifted = new Date(at.getTime() + 9 * 3_600_000).toISOString();
  return `${shifted.slice(0, 19)}+0900`;
}

function parseCar(body: unknown): Answer<CarRoute> {
  const first = record(record(list(record(body).features)[0]).properties);
  if (!isNumber(first.totalTime) || !isNumber(first.totalDistance)) return unavailable('invalid_response');
  return { status: 'ok', durationS: first.totalTime, distanceM: first.totalDistance, tollWon: isNumber(first.totalFare) ? first.totalFare : null };
}

function parseTransit(body: unknown): Answer<TransitRoute> {
  const itineraries = list(record(record(record(body).metaData).plan).itineraries).map(record);
  if (!itineraries.length) return unavailable('no_result');
  const fastest = itineraries.filter((i) => isNumber(i.totalTime)).sort((a, b) => (a.totalTime as number) - (b.totalTime as number))[0];
  if (!fastest || !isNumber(fastest.totalWalkTime) || !isNumber(fastest.transferCount)) return unavailable('invalid_response');
  const fare = record(record(fastest.fare).regular).totalFare;
  return {
    status: 'ok', durationS: fastest.totalTime as number, walkS: fastest.totalWalkTime, transfers: fastest.transferCount,
    fareWon: isNumber(fare) ? fare : null, modes: list(fastest.legs).map((leg) => String(record(leg).mode)),
  };
}

function parsePlaces(body: unknown): Answer<{ places: PlaceMatch[] }> {
  const items = list(record(record(record(body).searchPoiInfo).pois).poi).map(record);
  // TMAP lists a place's car park under the same id, right after the place. The first entry is the place.
  const seen = new Set<string>();
  const places = items.flatMap((item): PlaceMatch[] => {
    const latitude = Number(item.frontLat);
    const longitude = Number(item.frontLon);
    const poiId = textOrNull(item.id);
    const name = textOrNull(item.name);
    if (!poiId || !name || !Number.isFinite(latitude) || !Number.isFinite(longitude) || seen.has(poiId)) return [];
    seen.add(poiId);
    return [{ poiId, name, latitude, longitude, categories: {
      upper: textOrNull(item.upperBizName), middle: textOrNull(item.middleBizName), lower: textOrNull(item.lowerBizName),
    } }];
  });
  return places.length ? { status: 'ok', places } : unavailable('no_result');
}

export function createTmapClient(appKey: string | undefined, fetchFn: Fetch = fetch): RouteProvider {
  async function call<T>(url: URL, init: RequestInit, parse: (body: unknown) => Answer<T>): Promise<Answer<T>> {
    if (!appKey) return unavailable('not_configured');
    try {
      const response = await fetchFn(url, {
        ...init, headers: { ...init.headers, accept: 'application/json', appKey }, signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 429) return unavailable('quota_exceeded');
      if (response.status === 204) return unavailable('no_result');
      if (!response.ok) return unavailable('provider_error');
      return parse(await response.json());
    } catch {
      return unavailable('provider_error');
    }
  }
  const post = (body: object): RequestInit => ({
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const ends = (from: Point, to: Point) => ({
    startX: String(from.longitude), startY: String(from.latitude), endX: String(to.longitude), endY: String(to.latitude),
  });

  return {
    carRoute(from, to, departAt) {
      const coordinates = { ...ends(from, to), reqCoordType: 'WGS84GEO', resCoordType: 'WGS84GEO' };
      if (!departAt) {
        const url = new URL('/tmap/routes', BASE_URL);
        url.searchParams.set('version', '1');
        return call(url, post({ ...coordinates, startName: 'start', endName: 'end' }), parseCar);
      }
      const url = new URL('/tmap/routes/prediction', BASE_URL);
      url.searchParams.set('version', '1');
      return call(url, post({ routesInfo: {
        departure: { name: 'start', lon: coordinates.startX, lat: coordinates.startY },
        destination: { name: 'end', lon: coordinates.endX, lat: coordinates.endY },
        // TMAP names what it predicts: 'arrival' takes the departure time. Checked with a real call on 2026-11-10.
        predictionType: 'arrival', predictionTime: koreaTime(departAt),
      } }), parseCar);
    },
    transitRoute(from, to) {
      return call(new URL('/transit/routes', BASE_URL), post({ ...ends(from, to), count: 3, lang: 0, format: 'json' }), parseTransit);
    },
    searchPlaces(keyword) {
      const url = new URL('/tmap/pois', BASE_URL);
      url.searchParams.set('version', '1');
      url.searchParams.set('searchKeyword', keyword);
      url.searchParams.set('count', '10');
      return call(url, { method: 'GET' }, parsePlaces);
    },
  };
}
