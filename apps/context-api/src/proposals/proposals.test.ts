import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { ContextError, type ProposalService } from '@ruple/context-server';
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
    expect(proposals.list).toHaveBeenCalledWith('synthetic-user-01', 'proposed');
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

  it('closes what it owns when the service stops', async () => {
    const shutdown = vi.fn(async () => {});
    app = await createApp({ proposals: stubService(), shutdown, env: developmentEnv });
    await app.init();
    await app.close();
    app = undefined;
    expect(shutdown).toHaveBeenCalledOnce();
  });
});
