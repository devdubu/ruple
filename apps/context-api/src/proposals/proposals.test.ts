import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { ContextError, type EvidenceService, type PlaceService, type ProposalService } from '@ruple/context-server';
import { createApp } from '../app';

const proposalId = '11111111-1111-4111-8111-111111111111';
const commandId = '22222222-2222-4222-8222-222222222222';
const developmentEnv = { APP_ENV: 'development', HOST: '127.0.0.1', AUTH_MODE: 'development', DEV_USER_ID: 'synthetic-user-01', DEV_DEVICE_ID: 'phone-1' };
const url = `/api/v1/context/proposals`;

function stubService(overrides: Partial<ProposalService> = {}) {
  return {
    list: vi.fn(async () => ({ proposals: [] })),
    get: vi.fn(async () => ({ proposalId }) as never),
    respond: vi.fn(async () => ({ responseId: 'r', proposalStatus: 'proposed' }) as never),
    recordReaction: vi.fn(async () => ({ eventId: commandId, matched: true, receivedAt: '2026-11-09T00:00:00.000Z' })),
    ...overrides,
  } satisfies ProposalService;
}

describe('context proposals HTTP API', () => {
  let app: NestFastifyApplication | undefined;
  afterEach(async () => { await app?.close(); });

  async function start(proposals: ProposalService, env: Record<string, string> = developmentEnv) {
    app = await createApp({ proposals, env });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    return app;
  }
  const body = { commandId, version: 1, response: 'approved' };

  it('lists the waiting proposals of the verified user only', async () => {
    const proposals = stubService();
    const response = await (await start(proposals)).inject({ method: 'GET', url });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ proposals: [] });
    expect(proposals.list).toHaveBeenCalledWith('synthetic-user-01', 'proposed', undefined);
  });

  it('passes the surface on, and refuses an unknown one', async () => {
    const proposals = stubService();
    const app = await start(proposals);
    expect((await app.inject({ method: 'GET', url: `${url}?surface=car` })).statusCode).toBe(200);
    expect(proposals.list).toHaveBeenCalledWith('synthetic-user-01', 'proposed', { surface: 'car', vehicleRef: undefined });
    expect((await app.inject({ method: 'GET', url: `${url}?surface=watch` })).statusCode).toBe(400);
  });

  it('rejects business calls without an identity', async () => {
    const proposals = stubService();
    const response = await (await start(proposals, { APP_ENV: 'development', AUTH_MODE: 'deny' })).inject({ method: 'GET', url });
    expect(response.statusCode).toBe(401);
    expect(proposals.list).not.toHaveBeenCalled();
  });

  it('passes the identity and the answer to the service and returns 200', async () => {
    const proposals = stubService();
    const response = await (await start(proposals)).inject({ method: 'POST', url: `${url}/${proposalId}/responses`, payload: body });
    expect(response.statusCode).toBe(200);
    expect(proposals.respond).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'synthetic-user-01', deviceId: 'phone-1', source: 'development' }), proposalId, body);
  });

  it.each([
    ['a missing command key', { version: 1, response: 'approved' }],
    ['a command key that is not a UUID', { ...body, commandId: 'x' }],
    ['version zero', { ...body, version: 0 }],
    ['an unknown response', { ...body, response: 'maybe' }],
    ['a field the contract does not define', { ...body, userId: 'someone-else' }],
    ['an empty modification', { ...body, response: 'approved_modified', modification: {} }],
    ['a null modification', { ...body, modification: null }],
    ['a null field in the modification', { ...body, response: 'approved_modified', modification: { intervalDays: null } }],
    ['a bad departure time', { ...body, response: 'approved_modified', modification: { departureLocalTime: '25:00' } }],
    ['a weekday outside ISO', { ...body, response: 'approved_modified', modification: { weekdays: [0] } }],
    ['an interval below two weeks', { ...body, response: 'approved_modified', modification: { intervalDays: 3 } }],
    ['a field unknown to the modification', { ...body, response: 'approved_modified', modification: { intervalDays: 30, x: 1 } }],
  ])('rejects %s before reaching the service', async (_name, payload) => {
    const proposals = stubService();
    const response = await (await start(proposals)).inject({ method: 'POST', url: `${url}/${proposalId}/responses`, payload });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('INVALID_REQUEST');
    expect(proposals.respond).not.toHaveBeenCalled();
  });

  it('rejects an unknown status and a proposal ID that is not a UUID', async () => {
    const running = await start(stubService());
    expect((await running.inject({ method: 'GET', url: `${url}?status=nope` })).statusCode).toBe(400);
    expect((await running.inject({ method: 'GET', url: `${url}/abc` })).statusCode).toBe(400);
  });

  it.each([
    ['NOT_FOUND', 404],
    ['CONFLICT', 409],
    ['INVALID_REQUEST', 400],
  ] as const)('maps %s from the service to %i with the common error body', async (code, status) => {
    const proposals = stubService({ respond: vi.fn(async () => { throw new ContextError(code, 'internal detail'); }) });
    const response = await (await start(proposals)).inject({ method: 'POST', url: `${url}/${proposalId}/responses`, payload: body });
    expect(response.statusCode).toBe(status);
    expect(response.json().error.code).toBe(code);
    expect(response.body).not.toContain('internal detail');
  });

  it('records what track B reports about a routine', async () => {
    const proposals = stubService();
    const payload = { eventId: commandId, routineId: proposalId, reaction: 'routine_deleted', occurredAt: '2026-11-09T00:00:00Z' };
    const response = await (await start(proposals)).inject({ method: 'POST', url: '/api/v1/context/routine-reactions', payload });
    expect(response.statusCode).toBe(200);
    expect(proposals.recordReaction).toHaveBeenCalledWith(expect.objectContaining({ userId: 'synthetic-user-01' }), payload);
  });

  it.each([
    ['an unknown reaction', { reaction: 'liked' }],
    ['a local time offset', { occurredAt: '2026-11-09T09:00:00+09:00' }],
    ['a routine ID that is not a UUID', { routineId: 'x' }],
  ])('rejects a routine reaction with %s', async (_name, change) => {
    const proposals = stubService();
    const payload = { eventId: commandId, routineId: proposalId, reaction: 'routine_deleted', occurredAt: '2026-11-09T00:00:00Z', ...change };
    const response = await (await start(proposals)).inject({ method: 'POST', url: '/api/v1/context/routine-reactions', payload });
    expect(response.statusCode).toBe(400);
    expect(proposals.recordReaction).not.toHaveBeenCalled();
  });

  describe('learned places', () => {
    const placeId = '33333333-3333-4333-8333-333333333333';
    const stubPlaces = () => ({
      evidenceContext: vi.fn(async () => ({ placeId }) as never),
      options: vi.fn(async () => ({ options: [] }) as never),
      list: vi.fn(async () => ({ places: [] })),
      setLearning: vi.fn(async () => ({ placeId, learningExcluded: true })),
      forget: vi.fn(async () => ({ placeId, forgotten: true })),
      release: vi.fn(async () => ({ proposalId, released: true })),
    }) satisfies PlaceService;
    async function startPlaces(places: PlaceService) {
      app = await createApp({ proposals: stubService(), places, env: developmentEnv });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      return app;
    }

    it('shows only the verified user places and forgets on request', async () => {
      const places = stubPlaces();
      const running = await startPlaces(places);
      expect((await running.inject({ method: 'GET', url: '/api/v1/context/places' })).json()).toEqual({ places: [] });
      expect(places.list).toHaveBeenCalledWith('synthetic-user-01');
      expect((await running.inject({ method: 'POST', url: `/api/v1/context/places/${placeId}/forget` })).statusCode).toBe(200);
      expect(places.forget).toHaveBeenCalledWith('synthetic-user-01', placeId);
    });

    it('needs a true or false to change learning', async () => {
      const places = stubPlaces();
      const running = await startPlaces(places);
      const url = `/api/v1/context/places/${placeId}/learning`;
      expect((await running.inject({ method: 'POST', url, payload: { excluded: 'yes' } })).statusCode).toBe(400);
      expect(places.setLearning).not.toHaveBeenCalled();
      expect((await running.inject({ method: 'POST', url, payload: { excluded: true } })).statusCode).toBe(200);
    });

    it('lifts a hold for the verified user', async () => {
      const places = stubPlaces();
      const response = await (await startPlaces(places)).inject({ method: 'POST', url: `${url}/${proposalId}/release` });
      expect(response.statusCode).toBe(200);
      expect(places.release).toHaveBeenCalledWith(expect.objectContaining({ userId: 'synthetic-user-01' }), proposalId);
    });

    describe('facts about places', () => {
      const factsUrl = '/api/v1/context/evidence-context';

      it('answers for the verified user unless a development identity names another', async () => {
        const places = stubPlaces();
        const running = await startPlaces(places);
        expect((await running.inject({ method: 'GET', url: `${factsUrl}?placeId=${placeId}` })).statusCode).toBe(200);
        expect(places.evidenceContext).toHaveBeenLastCalledWith('synthetic-user-01', placeId);
        await running.inject({ method: 'GET', url: `${factsUrl}?placeId=${placeId}&userId=synthetic-user-02` });
        expect(places.evidenceContext).toHaveBeenLastCalledWith('synthetic-user-02', placeId);
      });

      it.each([
        ['a place ID that is not a UUID', '?placeId=x'],
        ['no place ID', ''],
        ['an unknown parameter', `?placeId=${placeId}&extra=1`],
      ])('rejects %s', async (_name, query) => {
        const places = stubPlaces();
        const response = await (await startPlaces(places)).inject({ method: 'GET', url: `${factsUrl}${query}` });
        expect(response.statusCode).toBe(400);
        expect(places.evidenceContext).not.toHaveBeenCalled();
      });

      it('answers a missing place with 404', async () => {
        const places = stubPlaces();
        places.evidenceContext.mockRejectedValueOnce(new ContextError('NOT_FOUND', 'place not found'));
        const response = await (await startPlaces(places)).inject({ method: 'GET', url: `${factsUrl}?placeId=${placeId}` });
        expect(response.statusCode).toBe(404);
      });

      it('gives place options to the verified user', async () => {
        const places = stubPlaces();
        const response = await (await startPlaces(places)).inject({ method: 'GET', url: '/api/v1/context/place-options' });
        expect(response.statusCode).toBe(200);
        expect(places.options).toHaveBeenCalledWith(expect.objectContaining({ userId: 'synthetic-user-01' }));
      });
    });
  });

  describe('car collector', () => {
    const evidenceUrl = '/api/v1/context/evidence';
    const common = { eventId: commandId, dataOrigin: 'emulator_live', deviceReceivedAt: '2026-11-09T00:00:00Z' };
    const item = { name: '', address: '', latitude: 0, longitude: 0, poiId: '', poiSubId: null, poiProvider: '' };
    const stubEvidence = () => ({
      ingest: vi.fn(async () => ({ eventId: commandId }) as never),
      geofences: vi.fn(async () => ({ geofences: [] })),
    }) satisfies EvidenceService;
    async function startCollector(evidence: EvidenceService) {
      app = await createApp({ proposals: stubService(), evidence, env: developmentEnv });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      return app;
    }

    it.each([
      ['a recent destination list', { kind: 'recent_destination_list', firstSinceAppStart: true, outcome: 'received', items: [item] }],
      ['a destination read', { kind: 'destination_intent', event: 'destination_read', destination: item }],
      ['an odometer value', { kind: 'vehicle_state', metric: 'odometer_km', outcome: 'received', valueNumber: 12346, unit: 'km' }],
      ['an unsupported value', { kind: 'vehicle_state', metric: 'engine_oil_level', outcome: 'unsupported', errorDetail: 'ERROR' }],
    ])('accepts %s', async (_name, payload) => {
      const evidence = stubEvidence();
      const response = await (await startCollector(evidence)).inject({ method: 'POST', url: evidenceUrl, payload: { ...common, ...payload } });
      expect(response.statusCode).toBe(200);
      expect(evidence.ingest).toHaveBeenCalledOnce();
    });

    it.each([
      ['an unknown kind', { kind: 'speed' }],
      ['a data mode from the client', { kind: 'destination_intent', event: 'route_cancelled', dataMode: 'real' }],
      ['synthetic data through the API', { kind: 'destination_intent', event: 'route_cancelled', dataOrigin: 'synthetic_seed' }],
      ['display coordinates', { kind: 'destination_intent', event: 'destination_read', destination: { ...item, displayLatitude: 1 } }],
      ['a received list without items', { kind: 'recent_destination_list', firstSinceAppStart: true, outcome: 'received' }],
      ['a failure with items', { kind: 'recent_destination_list', firstSinceAppStart: true, outcome: 'fetch_failed', items: [], errorDetail: 'x' }],
      ['a failure without detail', { kind: 'vehicle_state', metric: 'gear', outcome: 'fetch_failed' }],
      ['an unknown metric', { kind: 'vehicle_state', metric: 'speed', outcome: 'received', valueNumber: 1 }],
    ])('rejects %s', async (_name, payload) => {
      const evidence = stubEvidence();
      const response = await (await startCollector(evidence)).inject({ method: 'POST', url: evidenceUrl, payload: { ...common, ...payload } });
      expect(response.statusCode).toBe(400);
      expect(evidence.ingest).not.toHaveBeenCalled();
    });

    it('needs a known data origin for the zone list', async () => {
      const evidence = stubEvidence();
      const running = await startCollector(evidence);
      expect((await running.inject({ method: 'GET', url: '/api/v1/context/geofences' })).statusCode).toBe(400);
      const response = await running.inject({ method: 'GET', url: '/api/v1/context/geofences?dataOrigin=emulator_live' });
      expect(response.statusCode).toBe(200);
      expect(evidence.geofences).toHaveBeenCalledWith(expect.objectContaining({ userId: 'synthetic-user-01' }), 'emulator_live');
    });
  });

  it('closes what it owns when the service stops', async () => {
    const shutdown = vi.fn(async () => {});
    app = await createApp({ proposals: stubService(), shutdown, env: developmentEnv });
    await app.init();
    await app.close();
    app = undefined;
    expect(shutdown).toHaveBeenCalledOnce();
  });
});
