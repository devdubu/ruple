// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientsProvider, AppQueryProvider, createApiClient } from '@ruple/platform-client';
import { DeviceProvider, ThemeProvider } from '@ruple/presentation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contextFeature } from '../index';

afterEach(cleanup);

// The reasons sit behind one tap so the card stays short.
const openWhy = async () => userEvent.click(await screen.findByText('왜 추천했나요?'));

const common = {
  version: 1, status: 'proposed', includesSynthetic: true, dataMode: 'test',
  explanation: { text: '근거 문장', source: 'template' },
};
const place = (name: string) => ({ placeId: 'p', name, registeredCategory: null, category: null });
const timed = {
  ...common, proposalId: '10000000-0000-4000-8000-000000000001', routineKind: 'commute', mode: 'timed', place: place('회사'),
  condition: { weekdays: [1, 2, 3, 4, 5], departureLocalTime: '08:05', timeZone: 'Asia/Seoul' }, basis: { confidence: 'frequent', observedDays: 16, matchedDays: 15 },
};
const confirm = { ...timed, proposalId: '10000000-0000-4000-8000-000000000002', mode: 'confirm',
  condition: { ...timed.condition, departureLocalTime: null }, basis: { confidence: null } };
const ask = {
  ...common, proposalId: '10000000-0000-4000-8000-000000000003', routineKind: 'accumulation', mode: 'ask', place: place('마트'),
  condition: { intervalDays: null, nextDueAt: null, choicesDays: [14, 30, 90], timeZone: 'Asia/Seoul' }, basis: { visitCount: 1 },
};
const maintenance = {
  ...common, proposalId: '10000000-0000-4000-8000-000000000004', routineKind: 'maintenance', mode: 'propose', place: place('정비소'),
  condition: { item: 'engine_oil', nextDueAt: '2027-05-09T00:00:00.000Z', baselineOdometerKm: null },
};

type Answer = () => Response;
const openPlaces = async () => userEvent.click(await screen.findByRole('button', { name: '내가 다니는 곳 관리' }));

function setup(proposals: unknown[], answers: Answer[] = [], places: unknown[] = []) {
  const posts: { url: string; body: Record<string, unknown> }[] = [];
  const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posts.push({ url: String(url), body: init.body ? JSON.parse(init.body as string) : {} });
      return (answers.shift() ?? (() => Response.json({ response: 'approved', approval: { state: 'pending' } })))();
    }
    if (String(url).includes('/place-checks')) return Response.json({ asOf: 'now', dataMode: 'test', checks: [] });
    if (String(url).includes('/commute-briefing')) return Response.json({ asOf: 'now', dataMode: 'test', surface: 'phone', missingPlaces: ['home'], trip: null, vehicle: [] });
    return String(url).includes('/context/places') ? Response.json({ places }) : Response.json({ proposals });
  }) as unknown as typeof globalThis.fetch;
  const client = createApiClient({ baseUrl: '/services/context', fetch });
  const clients = { context: client, automation: client, interaction: client, ai: client };
  const Page = contextFeature.Component;
  const HomeEntry = contextFeature.homeCards![0].Component;
  const wrap = (ui: React.ReactNode) => render(<AppQueryProvider scope="test"><ApiClientsProvider clients={clients}><ThemeProvider>{ui}</ThemeProvider></ApiClientsProvider></AppQueryProvider>);
  return { posts, fetch, renderPage: () => wrap(<Page />), renderHome: () => wrap(<HomeEntry />),
    renderCar: () => wrap(<DeviceProvider device="car"><Page /></DeviceProvider>) };
}

describe('proposal cards', () => {
  it('shows what is proposed, why, and that it comes from test data', async () => {
    setup([timed]).renderPage();
    expect(await screen.findByText('회사 출근')).toBeVisible();
    expect(screen.getByText('08:05')).toBeVisible();
    expect(screen.getByRole('img', { name: '반복 요일 월 화 수 목 금' })).toBeVisible();
    expect(screen.getByText('16일 중 15일 이 시간에 나가셨어요')).toBeVisible();
    expect(screen.getByText('시험 자료')).toBeVisible();
    expect(screen.getByText('근거 문장')).not.toBeVisible();
    await openWhy();
    expect(screen.getByText('근거 문장')).toBeVisible();
    expect(screen.getByText('자주 있는 일')).toBeVisible();
  });

  it('says that an approval was recorded, not that the routine exists', async () => {
    const user = userEvent.setup();
    const { posts, renderPage } = setup([timed]);
    renderPage();
    await user.click(await screen.findByRole('button', { name: '챙겨 주세요' }));
    await screen.findByText('승인을 기록했어요. 루틴 반영은 진행 중이에요.');
    expect(posts[0].url).toContain(`/api/v1/context/proposals/${timed.proposalId}/responses`);
    expect(posts[0].body).toMatchObject({ version: 1, response: 'approved' });
    expect(posts[0].body.commandId).toMatch(/^[0-9a-f-]{36}$/);
    expect(posts[0].body).not.toHaveProperty('modification');
  });

  it('follows an approval until the routine is registered, asking with the same key', async () => {
    const user = userEvent.setup();
    const { posts, renderPage } = setup([timed], [
      () => Response.json({ response: 'approved', approval: { state: 'pending' } }),
      () => Response.json({ response: 'approved', approval: { state: 'succeeded' } }),
    ]);
    renderPage();
    await user.click(await screen.findByRole('button', { name: '챙겨 주세요' }));
    await screen.findByText('승인을 기록했어요. 루틴 반영은 진행 중이에요.');
    await screen.findByText('루틴에 추가했어요. 루틴 메뉴에서 볼 수 있어요.', {}, { timeout: 4000 });
    // The second request is the first one again, so the server records nothing new.
    expect(posts).toHaveLength(2);
    expect(posts[1]).toEqual(posts[0]);
  });

  it('says so when the routine could not be made', async () => {
    const user = userEvent.setup();
    const { renderPage } = setup([timed], [() => Response.json({ response: 'approved', approval: { state: 'failed' } })]);
    renderPage();
    await user.click(await screen.findByRole('button', { name: '챙겨 주세요' }));
    await screen.findByText('승인은 기록했지만 루틴을 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  });

  it('sends only what the user changed', async () => {
    const user = userEvent.setup();
    const { posts, renderPage } = setup([timed]);
    renderPage();
    await user.click(await screen.findByRole('button', { name: '시간 바꾸기' }));
    fireEvent.change(screen.getByLabelText('출발 시각'), { target: { value: '08:30' } });
    await user.click(screen.getByRole('button', { name: '이대로 챙겨 주세요' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toMatchObject({ response: 'approved_modified', modification: { departureLocalTime: '08:30' } });
    expect(posts[0].body.modification).not.toHaveProperty('weekdays');
  });

  it('does not send a change that changes nothing', async () => {
    const user = userEvent.setup();
    const { posts, renderPage } = setup([timed]);
    renderPage();
    await user.click(await screen.findByRole('button', { name: '시간 바꾸기' }));
    await user.click(screen.getByRole('button', { name: '이대로 챙겨 주세요' }));
    expect(await screen.findByText('바뀐 내용이 없어요.')).toBeVisible();
    expect(posts).toHaveLength(0);
  });

  it('asks for a departure time before a confirm card can be approved', async () => {
    const user = userEvent.setup();
    const { posts, renderPage } = setup([confirm]);
    renderPage();
    await screen.findByText('몇 시에 나가시는지 알려 주세요');
    expect(screen.queryByRole('button', { name: '챙겨 주세요' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '이대로 챙겨 주세요' }));
    expect(await screen.findByText('출발 시각을 입력해 주세요.')).toBeVisible();
    expect(posts).toHaveLength(0);
  });

  it('approves a leaving-home card as it is, without asking for a time', async () => {
    const leaving = { ...confirm, proposalId: '10000000-0000-4000-8000-000000000009',
      condition: { ...confirm.condition, leaving: { placeId: 'h', between: ['07:30', '10:20'] } } };
    const user = userEvent.setup();
    const { posts, renderPage } = setup([leaving]);
    renderPage();
    expect(await screen.findByText('집에서 나설 때')).toBeVisible();
    expect(screen.getByText('07:30~10:20 사이')).toBeVisible();
    expect(screen.getByText('나가시는 시각이 날마다 달랐어요')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '챙겨 주세요' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toMatchObject({ response: 'approved' });
    expect(posts[0].body).not.toHaveProperty('modification');
  });

  it('lets a leaving-home card change only the weekdays, or take a time', async () => {
    const leaving = { ...confirm, proposalId: '10000000-0000-4000-8000-000000000009',
      condition: { ...confirm.condition, leaving: { placeId: 'h', between: ['07:30', '10:20'] } } };
    const user = userEvent.setup();
    const { posts, renderPage } = setup([leaving]);
    renderPage();
    await user.click(await screen.findByRole('button', { name: '시간으로 정하기' }));
    await user.click(screen.getByRole('button', { name: '금' }));
    await user.click(screen.getByRole('button', { name: '이대로 챙겨 주세요' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toMatchObject({ response: 'approved_modified', modification: { weekdays: [1, 2, 3, 4] } });
    expect(posts[0].body.modification).not.toHaveProperty('departureLocalTime');
  });

  it('lets an ask card answer with one of the offered intervals', async () => {
    const user = userEvent.setup();
    const { posts, renderPage } = setup([ask]);
    renderPage();
    await user.click(await screen.findByRole('button', { name: '4주' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toMatchObject({ response: 'approved_modified', modification: { intervalDays: 30 } });
  });

  it('rejects an interval outside the allowed range', async () => {
    const user = userEvent.setup();
    const { posts, renderPage } = setup([ask]);
    renderPage();
    await user.click(await screen.findByText('직접 입력'));
    fireEvent.change(screen.getByLabelText('방문 간격(일)'), { target: { value: '3' } });
    await user.click(screen.getByRole('button', { name: '이대로 챙겨 주세요' }));
    expect(await screen.findByText('14일에서 365일 사이로 입력해 주세요.')).toBeVisible();
    expect(posts).toHaveLength(0);
  });

  it.each([
    ['a due date already past', '2026-09-05T00:00:00.000Z', '지금 갈 때예요'],
    ['a due date ahead', '2099-03-04T00:00:00.000Z', '다음 3월 4일'],
  ])('shows an interval with %s', async (_name, nextDueAt, text) => {
    const propose = { ...ask, proposalId: '10000000-0000-4000-8000-000000000005', mode: 'propose', place: place('세차장'),
      condition: { intervalDays: 35, nextDueAt, choicesDays: null, timeZone: 'Asia/Seoul' }, basis: { visitCount: 4 } };
    setup([propose]).renderPage();
    expect(await screen.findByText('5주마다')).toBeVisible();
    expect(screen.getByText(text)).toBeVisible();
  });

  it('offers no editing on a maintenance card', async () => {
    setup([maintenance]).renderPage();
    await screen.findByText('엔진오일 교체 챙기기');
    expect(screen.getByText('2027년 5월쯤')).toBeVisible();
    await openWhy();
    expect(screen.getByText('공식 기준')).toBeVisible();
    expect(screen.queryByRole('button', { name: /바꾸기/ })).not.toBeInTheDocument();
  });

  it.each([
    ['a commute read from trips', timed, '자주 있는 일', /^추정: 이동한/],
    ['a commute with no usable time', confirm, '확인 필요', /^미확인: 기록만으로는/],
    ['a place visited too rarely', ask, '확인 필요', /^미확인: 방문 기록이 적어/],
    ['maintenance without the odometer', maintenance, '공식 기준', /^확인: 교체 사실은.*기간으로만/],
  ])('tells estimated from unknown on %s', async (_name, proposal, badge, note) => {
    setup([proposal]).renderPage();
    await openWhy();
    expect(await screen.findByText(badge)).toBeVisible();
    expect(screen.getByText(note)).toBeVisible();
  });

  it('shows an adjustment as a change from what is approved, and keeping it as it is', async () => {
    const adjustment = { reason: 'drift', from: { departure: '08:05' }, observed: 7, baseProposalId: 'b' };
    const { posts, renderPage } = setup([{ ...timed, mode: 'adjust', adjustment, condition: { ...timed.condition, departureLocalTime: '07:40' } }]);
    renderPage();
    expect(await screen.findByText('07:40')).toBeVisible();
    expect(screen.getByText('08:05')).toHaveClass('line-through');
    await openWhy();
    expect(screen.getByText('조정 추천')).toBeVisible();
    expect(screen.getByText(/지금 루틴은 그대로예요/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: '그대로 둘게요' }));
    await waitFor(() => expect(posts[0]?.body).toMatchObject({ response: 'rejected' }));
  });

  it('asks for a change when the reason is repeated skips', async () => {
    const adjustment = { reason: 'repeated_skips', from: { departure: '08:05' }, observed: 3, baseProposalId: 'b' };
    setup([{ ...timed, mode: 'adjust', adjustment }]).renderPage();
    expect(await screen.findByLabelText('출발 시각')).toBeVisible();
    expect(screen.queryByRole('button', { name: '챙겨 주세요' })).not.toBeInTheDocument();
  });

  it('offers to make a routine without waiting for a proposal', async () => {
    setup([]).renderPage();
    expect(await screen.findByRole('link', { name: '추천을 기다리지 않고 루틴 직접 만들기' })).toHaveAttribute('href', '#/routines');
  });

  it('reuses the command key after no answer and takes a new one after a server answer', async () => {
    const user = userEvent.setup();
    const conflict = () => Response.json({ error: { code: 'CONFLICT', message: 'x', requestId: 'r-1' } }, { status: 409 });
    const { posts, renderPage } = setup([timed], [() => { throw new TypeError('offline'); }, conflict]);
    renderPage();
    await user.click(await screen.findByRole('button', { name: '챙겨 주세요' }));
    expect(await screen.findByText('네트워크 연결을 확인해주세요.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '챙겨 주세요' }));
    expect(await screen.findByText('정보가 변경됐어요. 최신 내용을 확인해주세요.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '챙겨 주세요' }));
    await waitFor(() => expect(posts).toHaveLength(3));
    expect(posts[1].body.commandId).toBe(posts[0].body.commandId);
    expect(posts[2].body.commandId).not.toBe(posts[1].body.commandId);
  });

  it('tells an empty result apart from a failure', async () => {
    setup([]).renderPage();
    expect(await screen.findByText('지금은 추천할 루틴이 없어요')).toBeVisible();
  });
});

describe('car screen', () => {
  it('shows one decision at a time', async () => {
    setup([timed, ask]).renderCar();
    await screen.findByText('회사 출근');
    expect(screen.queryByText('마트 챙기기')).not.toBeInTheDocument();
  });
});

describe('learned places', () => {
  const place = { placeId: '20000000-0000-4000-8000-000000000001', name: '세차장', address: null, source: 'intended', learningExcluded: false,
    visitCount: 4, lastVisitAt: '2026-08-01T05:10:00.000Z', holds: [] };
  const held = { ...place, holds: [{ proposalId: ask.proposalId, routineKind: 'accumulation', reason: 'rejected_twice', until: null }] };

  it('shows what was learned', async () => {
    setup([], [], [place]).renderPage();
    await openPlaces();
    expect(await screen.findByText('세차장')).toBeVisible();
    expect(screen.getByText('방문 4회 · 마지막 8월 1일')).toBeVisible();
  });

  it('excludes a place from learning', async () => {
    const user = userEvent.setup();
    const { posts, renderPage } = setup([], [() => Response.json({ placeId: place.placeId, learningExcluded: true })], [place]);
    renderPage();
    await openPlaces();
    await user.click(await screen.findByRole('button', { name: '학습에서 빼기' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ body: { excluded: true } });
    expect(posts[0].url).toContain(`/places/${place.placeId}/learning`);
  });

  it('asks before deleting and sends nothing when cancelled', async () => {
    const user = userEvent.setup();
    const { posts, renderPage } = setup([], [() => Response.json({ placeId: place.placeId, forgotten: true })], [place]);
    renderPage();
    await openPlaces();
    await user.click(await screen.findByRole('button', { name: '삭제' }));
    await user.click(await screen.findByRole('button', { name: '취소' }));
    expect(posts).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: '삭제' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].url).toContain(`/places/${place.placeId}/forget`);
  });

  it('lets the user lift a hold', async () => {
    const user = userEvent.setup();
    const { posts, renderPage } = setup([], [() => Response.json({ proposalId: ask.proposalId, released: true })], [held]);
    renderPage();
    await openPlaces();
    expect(await screen.findByText('두 번 거절해서 추천하지 않아요')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '다시 추천 받기' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].url).toContain(`/proposals/${ask.proposalId}/release`);
  });
});

describe('home card', () => {
  it('shows how many proposals wait and the first one', async () => {
    setup([timed, ask]).renderHome();
    expect(await screen.findByText('2건')).toBeVisible();
    expect(screen.getByText('회사 출근')).toBeVisible();
  });

  it('says so when proposals cannot be read', async () => {
    const client = createApiClient({ baseUrl: '/services/context', fetch: (async () => { throw new TypeError('offline'); }) as never });
    const HomeEntry = contextFeature.homeCards![0].Component;
    render(<AppQueryProvider scope="fail"><ApiClientsProvider clients={{ context: client, automation: client, interaction: client, ai: client }}>
      <HomeEntry /></ApiClientsProvider></AppQueryProvider>);
    expect(await screen.findByText('확인 실패')).toBeVisible();
  });
});
