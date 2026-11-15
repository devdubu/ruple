// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientsProvider, AppQueryProvider, createApiClient } from '@ruple/platform-client';
import { DeviceProvider, ThemeProvider } from '@ruple/presentation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlaceChecks } from './place-check';

afterEach(cleanup);

const placeId = '61141a9c-ec30-5ab7-8b7c-09a8cee404c2';
const visitId = '4a04cf72-c86c-5d9c-af7b-9f574659fead';
const shopCheck = {
  placeId, placeName: '합성 블루핸즈', visitId, arrivedAt: '2026-11-01T00:00:00.000Z', question: 'is_maintenance',
  match: { provider: 'tmap', name: '합성 블루핸즈', businessCategory: '교통편의 > 자동차시설 > 지정정비센터', distanceM: 12, fetchedAt: '2026-11-01T23:00:00.000Z' },
};

function setup(checks: unknown[], device: 'phone' | 'car' = 'phone') {
  const posts: { url: string; body: unknown }[] = [];
  const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posts.push({ url: String(url), body: JSON.parse(init.body as string) });
      return Response.json({ placeId, visitId, recorded: true, isMaintenance: true });
    }
    return Response.json({ asOf: '2026-11-02T00:00:00.000Z', dataMode: 'test', checks: posts.length ? [] : checks });
  }) as unknown as typeof globalThis.fetch;
  const client = createApiClient({ baseUrl: '/services/context', fetch });
  const clients = { context: client, automation: client, interaction: client, ai: client };
  render(<AppQueryProvider scope="test"><ApiClientsProvider clients={clients}><ThemeProvider>
    <DeviceProvider device={device}><PlaceChecks /></DeviceProvider>
  </ThemeProvider></ApiClientsProvider></AppQueryProvider>);
  return { posts, fetch: fetch as unknown as ReturnType<typeof vi.fn> };
}

describe('place check card', () => {
  it('says why it asks, then asks what was done before recording yes', async () => {
    const { posts } = setup([shopCheck]);
    expect(await screen.findByText('합성 블루핸즈은(는) 정비소인가요?')).toBeVisible();
    expect(screen.getByText(/TMAP 업종: 교통편의 > 자동차시설 > 지정정비센터/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: '맞아요' }));
    expect(posts).toEqual([]);
    await userEvent.click(await screen.findByRole('button', { name: '엔진오일 교체' }));
    await waitFor(() => expect(posts).toEqual([{ url: `/services/context/api/v1/context/place-checks/${placeId}/answer`, body: { visitId, isMaintenance: true, itemDone: 'engine_oil' } }]));
    await waitFor(() => expect(screen.queryByText(/무엇을 정비했나요/)).toBeNull());
  });

  it('records no in one step', async () => {
    const { posts } = setup([shopCheck]);
    await userEvent.click(await screen.findByRole('button', { name: '아니에요' }));
    await waitFor(() => expect(posts[0]?.body).toEqual({ visitId, isMaintenance: false }));
  });

  it('goes straight to the item for a known shop, and shows one question at a time', async () => {
    setup([{ ...shopCheck, question: 'item_done', match: null }, { ...shopCheck, visitId: placeId, placeName: '다른 곳' }]);
    expect(await screen.findByText('합성 블루핸즈에서 무엇을 정비했나요?')).toBeVisible();
    expect(screen.queryByText(/다른 곳/)).toBeNull();
  });

  it('lets the server decide in the car: nothing while driving, the question once parked', async () => {
    const driving = setup([], 'car');
    await waitFor(() => expect(driving.fetch).toHaveBeenCalled());
    expect(String(driving.fetch.mock.calls[0][0])).toContain('surface=car');
    expect(screen.queryByText(/정비소인가요/)).toBeNull();
    cleanup();
    setup([shopCheck], 'car');
    expect(await screen.findByText(/정비소인가요/)).toBeTruthy();
  });
});
