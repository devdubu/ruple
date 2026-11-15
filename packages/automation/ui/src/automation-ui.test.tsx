// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppQueryProvider } from '@ruple/platform-client';
import { DeviceProvider, ThemeProvider, type DeviceProfile } from '@ruple/presentation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockSources } from './data';
import { AutomationPage, ProposalCard, ProposalPage } from './index';
import { basisLabel, formatDateTime, formatDays, formatRelativeDay, formatSchedule, formatTarget, nextGuidance, nextRun, routineName, routineRepeatLabel, type Routine } from './model';
import { decodeProposalList } from './decode';
import { sampleProposals, sampleRoutines } from './sample-data';
import { accumulationAskExample, accumulationProposeExample, maintenanceProposeExample } from './track-a-examples';

afterEach(() => { cleanup(); mockSources.reset(); });
const renderWith = (device: DeviceProfile, ...pages: React.ReactNode[]) => render(
  <AppQueryProvider scope="test"><ThemeProvider><DeviceProvider device={device}>{pages}</DeviceProvider></ThemeProvider></AppQueryProvider>,
);
const renderRoutines = async () => { renderWith('phone', <AutomationPage key="routines" />); await screen.findAllByTestId('routine-card'); };
const dialog = () => within(screen.getAllByRole('dialog').at(-1) as HTMLElement);
const cards = () => screen.getAllByTestId('routine-card');

describe('routine management on the mock source', () => {
  it('formats ISO weekday schedules', () => {
    expect(formatDays([1, 2, 3, 4, 5])).toBe('평일');
    expect(formatDays([6, 7])).toBe('주말');
    expect(formatDays([1, 3, 5])).toBe('월·수·금');
    expect(formatSchedule({ type: 'weekly', days: [6], time: '10:00', tz: 'Asia/Seoul' })).toBe('토 10:00');
    expect(formatSchedule({ type: 'interval', every: { months: 3 }, anchor: '2026-08-01', time: '10:00', tz: 'Asia/Seoul' })).toBe('3개월마다 10:00');
    expect(formatSchedule({ type: 'state', when: {} })).toBe('차량 상태 조건');
  });

  it('shows routines approved from track A in plain words: target name, year when not this year, and the visit rhythm', () => {
    // 트랙 A가 승인해 등록한 정비 알림과 장주기 방문 알림의 모양(once·notify·proposal).
    const oil: Routine = { ...sampleRoutines[0], id: 'oil', kind: 'state', source: 'proposal', target: { subject: 'engine_oil' },
      schedule: { type: 'once', at: new Date(2027, 5, 13, 10, 20).toISOString() }, action: { type: 'notify' }, nextRunAt: new Date(2027, 5, 13, 10, 20).toISOString() };
    const mart: Routine = { ...oil, id: 'mart', kind: 'movement', target: sampleRoutines[0].target };
    expect(formatTarget(oil.target)).toBe('엔진오일');
    expect(formatTarget({ subject: 'unknown_item' })).toBe('차량 점검 항목');
    expect(formatDateTime(oil.nextRunAt as string, new Date(2026, 10, 15))).toBe('2027년 6월 13일 (일) 10:20');
    expect(formatDateTime(new Date(2026, 10, 24, 11, 0).toISOString(), new Date(2026, 10, 15))).toBe('11월 24일 (화) 11:00');
    const now = new Date(2026, 10, 15, 9, 0);
    expect(formatRelativeDay(new Date(2026, 10, 15, 23, 30).toISOString(), now)).toBe('오늘');
    expect(formatRelativeDay(new Date(2026, 10, 16, 0, 10).toISOString(), now)).toBe('내일');
    expect(formatRelativeDay(new Date(2026, 10, 24, 11, 0).toISOString(), now)).toBe('11월 24일 (화)');
    expect(formatRelativeDay(oil.nextRunAt as string, now)).toBe('2027년 6월 13일 (일)');
    expect(routineRepeatLabel(oil)).toBe('정비 주기에 맞춰');
    expect(routineRepeatLabel(mart)).toBe('방문 주기에 맞춰');
    expect(routineRepeatLabel({ ...mart, source: 'manual' })).toBe('한 번');
    expect(routineRepeatLabel(sampleRoutines[0])).toBe('평일');
  });

  it('puts only guidance routines on the home next-trip card', () => {
    const soon = new Date(Date.now() + 60_000).toISOString();
    const later = new Date(Date.now() + 86_400_000).toISOString();
    const reminder: Routine = { ...sampleRoutines[0], id: 'reminder', action: { type: 'notify' }, nextRunAt: soon };
    const drive: Routine = { ...sampleRoutines[0], id: 'drive', nextRunAt: later };
    expect(nextGuidance([reminder, drive])?.id).toBe('drive');
    expect(nextGuidance([reminder])).toBeUndefined();
    expect(nextGuidance([{ ...drive, status: 'inactive' }])).toBeUndefined();
  });

  it('names routines by place name and falls back to the address', () => {
    expect(routineName({ name: '헬스장', address: '서울특별시 시험구 시험로 3', category: 'OTHER', poiId: 'x' })).toBe('헬스장까지 길안내');
    expect(routineName({ name: '', address: '서울특별시 시험구 시험로 9', category: 'OTHER', poiId: 'y' })).toBe('서울특별시 시험구 시험로 9까지 길안내');
  });

  it('finds the next run strictly after the given moment using ISO weekdays', () => {
    const tuesday = new Date('2026-11-03T18:30:00+09:00');
    expect(nextRun([1, 3, 5], '21:00', tuesday)).toBe(new Date('2026-11-04T21:00:00+09:00').toISOString());
    expect(nextRun([1, 2, 3, 4, 5], '18:30', tuesday)).toBe(new Date('2026-11-04T18:30:00+09:00').toISOString());
    expect(nextRun([7], '09:00', tuesday)).toBe(new Date('2026-11-08T09:00:00+09:00').toISOString());
  });

  it('summarises the proposal basis as weeks and matched days', () => {
    expect(basisLabel(sampleProposals[0].basis)).toBe('최근 4주, 15일 중 12일 일치');
    expect(basisLabel({ ...sampleProposals[0].basis, observedDays: 0, matchedDays: 0 })).toBe('등록한 장소 기준');
  });

  it('moves an approved proposal into the routine list with the edited time', async () => {
    const user = userEvent.setup();
    renderWith('phone', <ProposalPage key="proposals" />, <AutomationPage key="routines" />);
    expect(await screen.findByRole('heading', { name: '회사까지 길안내' })).toBeInTheDocument();
    expect(screen.getByText('최근 4주 평일 15일 중 12일, 07:30 전후(±30분)에 출발했어요.')).toBeInTheDocument();
    expect(screen.getByText('최근 4주, 15일 중 12일 일치')).toBeInTheDocument();
    await screen.findAllByTestId('routine-card');
    await user.click(screen.getByLabelText('출발 예정'));
    await user.click(dialog().getByRole('option', { name: '20' }));
    await user.click(dialog().getByRole('button', { name: '완료' }));
    expect(screen.getByText('07:30에서 바꿨어요.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '승인' }));
    expect((await screen.findAllByText(/07:20 출발로 저장했어요/)).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByTestId('proposal-card')).not.toBeInTheDocument());
    expect(screen.getByText('지금은 추천할 루틴이 없어요')).toBeInTheDocument();
    await waitFor(() => expect(cards()).toHaveLength(3));
    expect(cards()[0]).toHaveTextContent('07:20');
  });

  it('hides a postponed proposal for the session without changing it', async () => {
    const user = userEvent.setup();
    renderWith('phone', <ProposalPage key="proposals" />);
    await screen.findByTestId('proposal-card');
    await user.click(screen.getByRole('button', { name: '나중에 다시 볼게요' }));
    expect(await screen.findByText('다음에 다시 보여 드릴게요.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('proposal-card')).not.toBeInTheDocument());
    expect(mockSources.snapshot().proposals).toHaveLength(1);
  });

  it('keeps the list when track A mixes in accumulation and maintenance proposals and only answers the commute card', async () => {
    mockSources.seedProposals(decodeProposalList({ proposals: [...sampleProposals, accumulationProposeExample, accumulationAskExample, maintenanceProposeExample] }));
    renderWith('phone', <ProposalPage key="proposals" />);
    expect(await screen.findAllByTestId('proposal-card')).toHaveLength(4);
    expect(screen.getByRole('heading', { name: '합성 세차장 방문 알림' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '합성 단골 마트 방문 알림' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '엔진오일 정비 알림' })).toBeInTheDocument();
    expect(screen.getByText(/5주쯤마다 오셨어요/)).toBeInTheDocument();
    expect(screen.getAllByText('이 종류의 추천은 아직 여기서 응답할 수 없어요.')).toHaveLength(3);
    expect(screen.getAllByRole('button', { name: '승인' })).toHaveLength(1);
  });

  it('asks for a departure time when the proposal has none and approves it as modified', async () => {
    const user = userEvent.setup();
    const [proposal] = sampleProposals;
    const confirm = { ...proposal, mode: 'confirm' as const, condition: { ...proposal.condition, departureLocalTime: null } };
    const respond = vi.fn();
    render(<ThemeProvider><ProposalCard proposal={confirm} onRespond={respond} /></ThemeProvider>);
    expect(screen.getByText('출발 시각을 정해 주세요.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '승인' }));
    expect(respond).toHaveBeenCalledWith(confirm, 'approved_modified', { departureLocalTime: '08:00' });
    cleanup();
    render(<ThemeProvider><ProposalCard proposal={proposal} onRespond={respond} /></ThemeProvider>);
    await user.click(screen.getByRole('button', { name: '승인' }));
    expect(respond).toHaveBeenLastCalledWith(proposal, 'approved');
  });

  it('adds a routine from the form with a default name', async () => {
    const user = userEvent.setup();
    await renderRoutines();
    await user.click(screen.getByRole('button', { name: '루틴 추가' }));
    await user.click(dialog().getByRole('button', { name: /^목적지/ }));
    await user.click(dialog().getByRole('button', { name: /^회사/ }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: '목적지 선택' })).not.toBeInTheDocument());
    await user.click(dialog().getByRole('button', { name: '토' }));
    await user.click(dialog().getByRole('button', { name: '추가' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByText('회사까지 길안내 루틴을 추가했어요.')).toBeInTheDocument();
    await waitFor(() => expect(cards()).toHaveLength(3));
    expect(cards()[0]).toHaveTextContent('회사까지 길안내');
    expect(within(cards()[0]).getByRole('img', { name: '반복 요일 월 화 수 목 금 토' })).toBeInTheDocument();
  });

  it('clears the weekday error as soon as a day is picked again', async () => {
    const user = userEvent.setup();
    await renderRoutines();
    await user.click(screen.getByRole('button', { name: '루틴 추가' }));
    for (const day of ['월', '화', '수', '목', '금']) await user.click(dialog().getByRole('button', { name: day }));
    await user.click(dialog().getByRole('button', { name: '추가' }));
    expect(dialog().getByRole('alert')).toHaveTextContent('요일을 하나 이상 골라 주세요.');
    await user.click(dialog().getByRole('button', { name: '토' }));
    expect(dialog().queryByRole('alert')).not.toBeInTheDocument();
  });

  it('edits name, place, days and time together as a new version', async () => {
    const user = userEvent.setup();
    await renderRoutines();
    await user.click(screen.getAllByRole('button', { name: '수정' })[0]);
    const name = dialog().getByLabelText('이름');
    await user.clear(name);
    await user.type(name, '퇴근');
    await user.click(dialog().getByRole('button', { name: /^목적지/ }));
    await user.type(dialog().getByLabelText('장소 검색'), '헬스');
    expect(dialog().queryByRole('button', { name: /^회사/ })).not.toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: /^헬스장/ }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: '목적지 선택' })).not.toBeInTheDocument());
    await user.click(dialog().getByRole('button', { name: '금' }));
    await user.click(dialog().getByLabelText('출발 예정'));
    await user.click(dialog().getByRole('option', { name: '오후' }));
    await user.click(dialog().getByRole('option', { name: '7' }));
    await user.click(dialog().getByRole('option', { name: '00' }));
    await user.click(dialog().getByRole('button', { name: '완료' }));
    await user.click(dialog().getByRole('button', { name: '저장' }));
    expect(await screen.findByText('루틴을 수정했어요.')).toBeInTheDocument();
    await waitFor(() => expect(cards()[0]).toHaveTextContent('퇴근'));
    expect(cards()[0]).toHaveTextContent('서울특별시 시험구 시험로 3');
    expect(within(cards()[0]).getByRole('img', { name: '반복 요일 월 화 수 목' })).toBeInTheDocument();
    expect(cards()[0]).toHaveTextContent('19:00');
    expect(mockSources.snapshot().routines[0].version).toBe(2);
  });

  it('skips the next run once', async () => {
    const user = userEvent.setup();
    await renderRoutines();
    const before = cards()[0].textContent;
    await user.click(screen.getAllByRole('button', { name: '건너뛰기' })[0]);
    expect(await screen.findByText(/다음 실행을 한 번 건너뛰어요/)).toBeInTheDocument();
    await waitFor(() => expect(cards()[0].textContent).not.toBe(before));
  });

  it('turns a routine off and on again with the switch', async () => {
    const user = userEvent.setup();
    await renderRoutines();
    const toggle = screen.getAllByRole('switch')[0];
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(await screen.findByText('집까지 길안내 루틴을 껐어요.')).toBeInTheDocument();
    await waitFor(() => expect(cards()[0]).toHaveAttribute('data-status', 'inactive'));
    expect(cards()[0]).toHaveTextContent('꺼짐');
    expect(screen.getAllByRole('button', { name: '건너뛰기' })).toHaveLength(1);
    await user.click(screen.getAllByRole('switch')[0]);
    await waitFor(() => expect(cards()[0]).toHaveAttribute('data-status', 'active'));
    expect(screen.getAllByRole('button', { name: '건너뛰기' })).toHaveLength(2);
  });

  it('limits the car routine list to switches and skipping', async () => {
    const user = userEvent.setup();
    renderWith('car', <AutomationPage key="routines" />);
    await screen.findAllByTestId('routine-card');
    expect(screen.queryByRole('button', { name: '수정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '삭제' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '루틴 추가' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('switch')).toHaveLength(2);
    await user.click(screen.getAllByRole('button', { name: '건너뛰기' })[0]);
    expect(await screen.findByText(/다음 실행을 한 번 건너뛰어요/)).toBeInTheDocument();
    await user.click(screen.getAllByRole('switch')[0]);
    await waitFor(() => expect(cards()[0]).toHaveTextContent('꺼짐'));
  });

  it('approves a proposal on the car with the proposed time', async () => {
    const user = userEvent.setup();
    renderWith('car', <ProposalPage key="proposals" />, <AutomationPage key="routines" />);
    await screen.findByTestId('proposal-card');
    await screen.findAllByTestId('routine-card');
    expect(screen.queryByLabelText('출발 예정')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '승인' }));
    expect((await screen.findAllByText(/07:30 출발로 저장했어요/)).length).toBeGreaterThan(0);
    await waitFor(() => expect(cards()).toHaveLength(3));
    expect(cards()[0]).toHaveTextContent('07:30');
    expect(screen.getByText('지금은 추천할 루틴이 없어요')).toBeInTheDocument();
  });

  it('removes a routine only after confirming in the dialog', async () => {
    const user = userEvent.setup();
    await renderRoutines();
    await user.click(screen.getAllByRole('button', { name: '삭제' })[0]);
    await user.click(screen.getByRole('button', { name: '취소' }));
    expect(cards()).toHaveLength(2);
    await user.click(screen.getAllByRole('button', { name: '삭제' })[0]);
    await user.click(screen.getByRole('dialog').querySelector('button:last-of-type') as HTMLElement);
    expect(await screen.findByText('루틴을 삭제했어요.')).toBeInTheDocument();
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.queryByText('집까지 길안내')).not.toBeInTheDocument();
  });

  it('shows the latest list after a version conflict instead of a stale card', async () => {
    const user = userEvent.setup();
    await renderRoutines();
    // 다른 기기에서 먼저 고친 상황: 화면이 든 버전은 1인데 저장소는 2가 됐다.
    const [first] = mockSources.snapshot().routines;
    await mockSources.routines.update(first.id, first.version, { name: '먼저 바뀐 이름', place: first.target as never, days: [1], time: '09:00' });
    await user.click(screen.getAllByRole('switch')[0]);
    // 이 문구는 공통 모듈(platform-client)의 충돌 오류 문구다.
    expect(await screen.findByText('정보가 변경됐어요. 최신 내용을 확인해주세요.')).toBeInTheDocument();
    await waitFor(() => expect(cards()[0]).toHaveTextContent('먼저 바뀐 이름'));
    expect(cards()[0]).toHaveAttribute('data-status', 'active');
  });
});
