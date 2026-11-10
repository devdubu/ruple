import { describe, expect, it, vi } from 'vitest';
import { createTmapClient, type Fetch } from './tmap-client';

const home = { latitude: 37.5665, longitude: 126.978 };
const office = { latitude: 37.4129, longitude: 127.0938 };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const answering = (response: Response) => vi.fn<Fetch>(async () => response);
const carBody = { type: 'FeatureCollection', features: [{ properties: { totalTime: 2460, totalDistance: 24100, totalFare: 3000 } }, { properties: { index: 1 } }] };
const itinerary = (totalTime: number) => ({
  totalTime, totalWalkTime: 540, transferCount: 1, fare: { regular: { totalFare: 1650 } },
  legs: [{ mode: 'WALK' }, { mode: 'SUBWAY' }],
});

describe('TMAP client', () => {
  it('does not call out without a key', async () => {
    const fetchFn = answering(json(carBody));
    await expect(createTmapClient(undefined, fetchFn).carRoute(home, office)).resolves.toEqual({ status: 'unavailable', reason: 'not_configured' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('reads the car route total and sends longitude as X', async () => {
    const fetchFn = answering(json(carBody));
    await expect(createTmapClient('key', fetchFn).carRoute(home, office)).resolves.toEqual({ status: 'ok', durationS: 2460, distanceM: 24100, tollWon: 3000 });
    const [url, init] = fetchFn.mock.calls[0];
    expect(url.pathname).toBe('/tmap/routes');
    expect((init.headers as Record<string, string>).appKey).toBe('key');
    expect(JSON.parse(init.body as string)).toMatchObject({ startX: '126.978', startY: '37.5665', endX: '127.0938', endY: '37.4129' });
  });

  it('asks the prediction route for a future departure in Korea time', async () => {
    const fetchFn = answering(json(carBody));
    await createTmapClient('key', fetchFn).carRoute(home, office, new Date('2026-11-11T22:30:00.000Z'));
    const [url, init] = fetchFn.mock.calls[0];
    expect(url.pathname).toBe('/tmap/routes/prediction');
    expect(JSON.parse(init.body as string).routesInfo).toMatchObject({ predictionType: 'arrival', predictionTime: '2026-11-12T07:30:00+0900' });
  });

  it('picks the fastest transit route', async () => {
    const body = { metaData: { plan: { itineraries: [itinerary(3900), itinerary(3300), itinerary(4200)] } } };
    await expect(createTmapClient('key', answering(json(body))).transitRoute(home, office)).resolves.toEqual({
      status: 'ok', durationS: 3300, walkS: 540, transfers: 1, fareWon: 1650, modes: ['WALK', 'SUBWAY'],
    });
  });

  it('keeps a transit route whose fare is missing', async () => {
    const body = { metaData: { plan: { itineraries: [{ ...itinerary(3000), fare: undefined }] } } };
    await expect(createTmapClient('key', answering(json(body))).transitRoute(home, office)).resolves.toMatchObject({ status: 'ok', fareWon: null });
  });

  it('reads place names, coordinates and business categories', async () => {
    const body = { searchPoiInfo: { pois: { poi: [
      { id: '1', name: '합성 정비소', frontLat: '37.4', frontLon: '127.1', upperBizName: '자동차', middleBizName: '정비', lowerBizName: '' },
      { id: '1', name: '합성 정비소 주차장', frontLat: '37.4', frontLon: '127.1' },
      { id: '', name: '식별자 없음', frontLat: '37.4', frontLon: '127.1' },
    ] } } };
    const fetchFn = answering(json(body));
    await expect(createTmapClient('key', fetchFn).searchPlaces('정비소')).resolves.toEqual({
      status: 'ok', places: [{ poiId: '1', name: '합성 정비소', latitude: 37.4, longitude: 127.1, categories: { upper: '자동차', middle: '정비', lower: null } }],
    });
    expect(fetchFn.mock.calls[0][0].searchParams.get('searchKeyword')).toBe('정비소');
  });

  it.each([
    ['too many calls', new Response('{}', { status: 429 }), 'quota_exceeded'],
    ['no content', new Response(null, { status: 204 }), 'no_result'],
    ['a server error', new Response('{}', { status: 500 }), 'provider_error'],
    ['a refused key', new Response('{}', { status: 403 }), 'provider_error'],
    ['an unexpected body', json({ features: [] }), 'invalid_response'],
    ['a body that is not JSON', new Response('not json'), 'provider_error'],
  ])('answers unavailable on %s', async (_name, response, reason) => {
    await expect(createTmapClient('key', answering(response)).carRoute(home, office)).resolves.toEqual({ status: 'unavailable', reason });
  });

  it('answers unavailable when the network fails', async () => {
    const fetchFn = vi.fn<Fetch>(async () => { throw new Error('connection refused'); });
    await expect(createTmapClient('key', fetchFn).transitRoute(home, office)).resolves.toEqual({ status: 'unavailable', reason: 'provider_error' });
  });

  it('tells no transit route from a broken answer', async () => {
    const body = { metaData: { plan: { itineraries: [] } } };
    await expect(createTmapClient('key', answering(json(body))).transitRoute(home, office)).resolves.toEqual({ status: 'unavailable', reason: 'no_result' });
  });
});
