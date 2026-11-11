// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ApiClientsProvider, AppQueryProvider, createApiClient } from '@ruple/platform-client';
import { DeviceProvider, ThemeProvider } from '@ruple/presentation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommuteBriefing as Briefing } from './api';
import { CommuteBriefing } from './commute-briefing';

afterEach(cleanup);

const fetchedAt = '2026-11-01T14:50:00.000Z';
const ids = { placeId: '61141a9c-ec30-5ab7-8b7c-09a8cee404c2' };
const ready: Briefing = {
  asOf: '2026-11-01T15:00:00.000Z', dataMode: 'test', surface: 'phone', missingPlaces: [],
  trip: {
    from: { ...ids, name: '합성 집' }, to: { ...ids, name: '합성 회사' },
    departure: { localTime: '08:05', at: '2026-11-01T23:05:00.000Z', basis: 'pattern' },
    car: { status: 'ok', fetchedAt, source: 'tmap', basis: 'predicted', durationS: 2460, distanceM: 24_100, tollWon: 1200 },
    transit: { status: 'ok', fetchedAt, source: 'tmap', basis: 'now', durationS: 3900, walkS: 540, transfers: 1, fareWon: 1650, modes: ['SUBWAY'] },
    comparison: { faster: 'car', differenceS: 1440, sameTime: false },
    habit: { usualDriveS: 1800, driveDays: 18, weekdays: 20, windowDays: 28 },
  },
  vehicle: [
    { metric: 'ev_soc_percent', area: null, source: 'pleos_vehicle', status: 'present', value: 62, unit: 'percent', receivedAt: fetchedAt, lastConfirmedAt: null },
    { metric: 'door_lock', area: null, source: 'pleos_vehicle', status: 'stale', value: 'LOCKED', unit: null, receivedAt: fetchedAt, lastConfirmedAt: null },
    { metric: 'fuel_percent', area: null, source: 'pleos_vehicle', status: 'unsupported', value: null, unit: null, receivedAt: fetchedAt, lastConfirmedAt: null },
  ],
};

function show(briefing: Briefing, device: 'phone' | 'car' = 'phone') {
  const fetch = vi.fn(async () => Response.json(briefing)) as unknown as typeof globalThis.fetch;
  const client = createApiClient({ baseUrl: '/services/context', fetch });
  const clients = { context: client, automation: client, interaction: client, ai: client };
  render(<AppQueryProvider scope="test"><ApiClientsProvider clients={clients}><ThemeProvider>
    <DeviceProvider device={device}><CommuteBriefing /></DeviceProvider>
  </ThemeProvider></ApiClientsProvider></AppQueryProvider>);
  return fetch as unknown as ReturnType<typeof vi.fn>;
}

describe('commute briefing', () => {
  it('compares both ways, naming each source and the time it refers to', async () => {
    show(ready);
    expect(await screen.findByText('자동차가 24분 더 빨라요')).toBeVisible();
    expect(screen.getByText('41')).toBeVisible();
    expect(screen.getByText('24.1km · 통행료 1,200원')).toBeVisible();
    expect(screen.getByText(/TMAP 출발 시각 예측/)).toBeVisible();
    expect(screen.getByText('65')).toBeVisible();
    expect(screen.getByText('환승 1회 · 도보 9분 · 1,650원')).toBeVisible();
    expect(screen.getByText(/TMAP 지금 시각 기준/)).toBeVisible();
    expect(screen.getByText(/평소 08:05 출발 기준/)).toBeVisible();
    expect(screen.getByText('시험 자료')).toBeVisible();
  });

  it('states a difference that matches the two times shown', async () => {
    const trip = ready.trip as NonNullable<Briefing['trip']>;
    const car = { ...trip.car, durationS: 2950 } as NonNullable<Briefing['trip']>['car'];
    const transit = { ...trip.transit, durationS: 3813 } as NonNullable<Briefing['trip']>['transit'];
    show({ ...ready, trip: { ...trip, car, transit, comparison: { faster: 'car', differenceS: 863, sameTime: false } } });
    expect(await screen.findByText('자동차가 15분 더 빨라요')).toBeVisible();
  });

  it('compares today with my own usual drive, from the car records', async () => {
    show(ready);
    expect(await screen.findByText('평소 30분보다 11분 더 걸려요')).toBeVisible();
    expect(screen.getByText(/최근 4주 평일 20일 중 18일 차로 출근하셨어요/)).toBeVisible();
  });

  it('says nothing about usual before there are enough drives', async () => {
    const trip = ready.trip as NonNullable<Briefing['trip']>;
    show({ ...ready, trip: { ...trip, habit: { usualDriveS: null, driveDays: 1, weekdays: 20, windowDays: 28 } } });
    await screen.findByText('자동차가 24분 더 빨라요');
    expect(screen.queryByText(/평소 [0-9]+분/)).toBeNull();
  });

  it('points out a clearly faster transit to someone who nearly always drives, and only then', async () => {
    const trip = ready.trip as NonNullable<Briefing['trip']>;
    const car = { ...trip.car, durationS: 4800 } as NonNullable<Briefing['trip']>['car'];
    const comparison = { faster: 'transit' as const, differenceS: 900, sameTime: false };
    show({ ...ready, trip: { ...trip, car, comparison } });
    expect(await screen.findByText('오늘은 대중교통이 15분 더 빨라요')).toBeVisible();
  });

  it('states the same difference plainly to someone who rarely drives', async () => {
    const trip = ready.trip as NonNullable<Briefing['trip']>;
    const car = { ...trip.car, durationS: 4800 } as NonNullable<Briefing['trip']>['car'];
    const comparison = { faster: 'transit' as const, differenceS: 900, sameTime: false };
    show({ ...ready, trip: { ...trip, car, comparison, habit: { usualDriveS: null, driveDays: 4, weekdays: 20, windowDays: 28 } } });
    expect(await screen.findByText('대중교통이 15분 더 빨라요')).toBeVisible();
  });

  it('shows the last vehicle values, marks an old one and leaves out what never arrived', async () => {
    show(ready);
    expect(await screen.findByText('62%')).toBeVisible();
    expect(screen.getByText('잠김 (오래된 값)')).toBeVisible();
    expect(screen.queryByText('연료')).toBeNull();
    expect(screen.getByText(/차량에서 마지막으로 받은 값/)).toBeVisible();
  });

  it('keeps the other values when one side is unavailable', async () => {
    const trip = ready.trip as NonNullable<Briefing['trip']>;
    show({ ...ready, trip: { ...trip, transit: { status: 'unavailable', reason: 'quota_exceeded' }, comparison: null } });
    expect(await screen.findByText('오늘 확인할 수 있는 횟수를 다 썼어요')).toBeVisible();
    expect(screen.getByText('24.1km · 통행료 1,200원')).toBeVisible();
    expect(screen.getByText('합성 회사까지')).toBeVisible();
  });

  it('asks for the missing place', async () => {
    show({ ...ready, trip: null, missingPlaces: ['home', 'office'], vehicle: [] });
    expect(await screen.findByText('내비 즐겨찾기에 집, 회사 등록이 필요해요')).toBeVisible();
  });

  it('asks as the car when opened in the car, and names the navigation as the source', async () => {
    const trip = ready.trip as NonNullable<Briefing['trip']>;
    const fetch = show({ ...ready, trip: { ...trip, car: { status: 'ok', fetchedAt, source: 'pleos_navigation', basis: 'now', durationS: 2300, distanceM: 24_000, tollWon: null } } }, 'car');
    expect(await screen.findByText(/차량 내비 안내값/)).toBeVisible();
    expect(String(fetch.mock.calls[0][0])).toContain('surface=car');
  });
});
