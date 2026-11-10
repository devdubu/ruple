// How track B's HTTP answers become delivery outcomes, without a server.
import { describe, expect, it, vi } from 'vitest';
import type { OutboxPayload } from './events';
import { createHttpAutomationClient } from './http-automation';

const payload = { schema: 'draft', commandRef: 'approval:1' } as unknown as OutboxPayload;
const approval = { eventType: 'routine_approval_requested' as const, eventKey: 'approval:1', payload };
const answer = (status: number, body: unknown) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));

describe('HTTP client for track B', () => {
  it('posts the stored request unchanged to the approvals endpoint', async () => {
    const fetchFn = answer(201, { outcome: 'succeeded', routineRef: 'r1', routineVersion: 1 });
    await createHttpAutomationClient('http://b.local:3002', fetchFn).send(approval);
    const [url, init] = fetchFn.mock.calls[0];
    expect(String(url)).toBe('http://b.local:3002/api/v1/routines/approvals');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual(payload);
  });

  it('identifies itself only when a service token is set', async () => {
    const plain = answer(201, { routineRef: 'r1', routineVersion: 1 });
    await createHttpAutomationClient('http://b.local', plain).send(approval);
    expect((plain.mock.calls[0][1]?.headers as Record<string, string>).authorization).toBeUndefined();
    const signed = answer(201, { routineRef: 'r1', routineVersion: 1 });
    await createHttpAutomationClient('http://b.local', signed, 'service-token').send(approval);
    expect((signed.mock.calls[0][1]?.headers as Record<string, string>).authorization).toBe('Bearer service-token');
  });

  it('records the routine a 201 created, with the version as text', async () => {
    const client = createHttpAutomationClient('http://b.local', answer(201, { routineRef: 'r1', routineVersion: 3 }));
    expect(await client.send(approval)).toEqual({ outcome: 'succeeded', routineRef: 'r1', routineVersion: '3' });
  });

  it('leaves the routine IDs out of an unreadable success', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => new Response('not json', { status: 200 }));
    expect(await createHttpAutomationClient('http://b.local', fetchFn).send(approval)).toEqual({ outcome: 'succeeded' });
  });

  it('treats 409 as a conflict and 400 as a refusal, keeping only the code', async () => {
    const conflict = createHttpAutomationClient('http://b.local', answer(409, { error: { code: 'CONFLICT', message: 'a place name' } }));
    expect(await conflict.send(approval)).toEqual({ outcome: 'conflict', reason: '409 CONFLICT' });
    const refused = createHttpAutomationClient('http://b.local', answer(400, { error: { code: 'INVALID_REQUEST', message: 'a place name' } }));
    expect(await refused.send(approval)).toEqual({ outcome: 'failed', reason: '400 INVALID_REQUEST' });
  });

  it.each([401, 403, 404, 429, 500, 503])('counts %i as no answer so the request is sent again', async (status) => {
    await expect(createHttpAutomationClient('http://b.local', answer(status, {})).send(approval)).rejects.toThrow(String(status));
  });

  it('counts a network failure as no answer', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => { throw new TypeError('fetch failed'); });
    await expect(createHttpAutomationClient('http://b.local', fetchFn).send(approval)).rejects.toThrow('fetch failed');
  });

  it('posts a baseline update to the baselines endpoint', async () => {
    const fetchFn = answer(200, { outcome: 'applied', routineRef: 'r1', routineVersion: 2 });
    const event = { eventType: 'baseline_updated' as const, eventKey: 'baseline:1', payload };
    expect((await createHttpAutomationClient('http://b.local', fetchFn).send(event)).outcome).toBe('succeeded');
    expect(String(fetchFn.mock.calls[0][0])).toBe('http://b.local/api/v1/routines/baselines');
  });

  it('refuses an address that is not a URL when the server starts', () => {
    expect(() => createHttpAutomationClient('not a url')).toThrow();
  });
});
