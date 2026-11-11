// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppQueryProvider } from '@ruple/platform-client';
import { DeviceProvider, ThemeProvider, type DeviceProfile } from '@ruple/presentation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockExecutions } from './data';
import { CarTodayView, InteractionPage, TodayExecutions, type ExecutionCommands } from './index';
import { isOpenAlert, reportedAt, type Execution } from './model';
import { sampleExecutions } from './sample-data';

afterEach(() => { cleanup(); mockExecutions.reset(); });
const renderPage = (device: DeviceProfile = 'phone') => render(
  <AppQueryProvider scope="test"><ThemeProvider><DeviceProvider device={device}><InteractionPage /></DeviceProvider></ThemeProvider></AppQueryProvider>,
);
const noop: ExecutionCommands = { snooze: vi.fn(), confirmNow: vi.fn(), cancel: vi.fn(), retry: vi.fn() };
const commute = sampleExecutions[0];
const rows = () => screen.getAllByTestId('execution-row');

describe('executions on the mock source', () => {
  it('reads the last reported time per status from the timeline', () => {
    const at = reportedAt(commute);
    expect(Object.keys(at)).toEqual(['planned', 'due', 'requested', 'accepted']);
    expect(reportedAt({ ...commute, timeline: null })).toEqual({});
  });

  it('shows notify runs as alerts only once they are due and not snoozed', () => {
    const alert = sampleExecutions[2];
    expect(isOpenAlert(alert)).toBe(true);
    expect(isOpenAlert({ ...alert, status: 'planned' })).toBe(false);
    expect(isOpenAlert({ ...alert, status: 'snoozed' })).toBe(false);
    expect(isOpenAlert({ ...alert, status: 'succeeded' })).toBe(false);
    expect(isOpenAlert(commute)).toBe(false);
  });

  it('shows an empty state when nothing is planned today', () => {
    render(<TodayExecutions executions={[]} commands={noop} />);
    expect(screen.getByText('오늘 예정된 실행이 없어요')).toBeInTheDocument();
    expect(screen.queryByTestId('today-list')).not.toBeInTheDocument();
  });

  it('opens the past executions on demand and pages with the server cursor', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByTestId('execution-row');
    expect(screen.queryByText('확인 안 됨')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '지난 실행 펼치기' }));
    expect(await screen.findAllByTestId('past-row')).toHaveLength(3);
    expect(screen.getByText('확인 안 됨')).toBeInTheDocument();
    expect(screen.getByText('실패')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '더 보기' })).not.toBeInTheDocument();
  });

  it('lists today with the active timeline, keeps planned runs on one line and shows the due alert', async () => {
    renderPage();
    await screen.findAllByTestId('execution-row');
    expect(screen.getByTestId('alert-card')).toHaveTextContent('세차한 지 3개월이 지났어요');
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toHaveTextContent('07:30');
    expect(rows()[0]).toHaveTextContent('회사까지 길안내');
    expect(within(rows()[0]).getByRole('listitem', { current: 'step' })).toHaveTextContent('차량 접수');
    expect(rows()[1]).toHaveTextContent('18:30');
    expect(rows()[1]).toHaveTextContent('예정');
    expect(within(rows()[1]).queryByRole('list')).not.toBeInTheDocument();
    expect(screen.getByText('지난 실행')).toBeInTheDocument();
  });

  it('offers only the commands the server allows and reflects a snooze', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByTestId('execution-row');
    const planned = within(rows()[1]);
    expect(planned.getByRole('button', { name: '지금 길안내' })).toBeInTheDocument();
    expect(planned.getByRole('button', { name: '취소' })).toBeInTheDocument();
    expect(within(rows()[0]).queryByRole('button', { name: '다음에' })).not.toBeInTheDocument();
    expect(within(rows()[0]).getByRole('button', { name: '취소' })).toBeInTheDocument();
    await user.click(planned.getByRole('button', { name: '다음에' }));
    expect(await screen.findByText(/에 다시 알려드려요\./)).toBeInTheDocument();
    await waitFor(() => expect(rows()[1]).toHaveAttribute('data-status', 'snoozed'));
    expect(rows()[1]).toHaveTextContent('미룸');
    expect(within(rows()[1]).getByRole('button', { name: '지금 길안내' })).toBeInTheDocument();
    expect(within(rows()[1]).queryByRole('button', { name: '다음에' })).not.toBeInTheDocument();
  });

  it('treats a cancel of a run the vehicle already has as a request, not a result', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByTestId('execution-row');
    await user.click(within(rows()[0]).getByRole('button', { name: '취소' }));
    expect(await screen.findByRole('heading', { name: '길안내 요청을 취소할까요?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '취소하기' }));
    expect(await screen.findByText('취소 요청을 보냈어요. 차량이 확인하면 취소돼요.')).toBeInTheDocument();
    await waitFor(() => expect(rows()[0]).toHaveAttribute('data-status', 'cancelled'));
    expect(within(rows()[0]).queryByRole('button')).not.toBeInTheDocument();
  });

  it('never calls the end of navigation an arrival', () => {
    render(<TodayExecutions executions={[{ ...commute, status: 'in_progress' }]} commands={noop} />);
    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('내비가 안내를 시작했어요');
    cleanup();
    render(<TodayExecutions executions={[{ ...commute, status: 'succeeded' }]} commands={noop} />);
    expect(screen.getByTestId('execution-row')).toHaveTextContent('길안내 종료');
    expect(screen.queryByText(/도착/)).not.toBeInTheDocument();
  });

  it('renders the car confirmation and starts navigation with one tap', async () => {
    const user = userEvent.setup();
    renderPage('car');
    expect(await screen.findByRole('heading', { name: '회사로 길안내를 시작할까요?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '길안내 시작' }));
    expect(await screen.findByRole('heading', { name: '회사로 안내 중' })).toBeInTheDocument();
    expect(screen.getByText('길안내 중')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.getByRole('heading', { name: '오늘 길안내' })).toBeInTheDocument();
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toHaveTextContent('길안내 중');
  });

  it('ends navigation from the car as the vehicle app stand-in and never calls it an arrival', async () => {
    const user = userEvent.setup();
    renderPage('car');
    await screen.findByRole('heading', { name: '회사로 길안내를 시작할까요?' });
    await user.click(screen.getByRole('button', { name: '길안내 시작' }));
    await screen.findByRole('heading', { name: '회사로 안내 중' });
    await user.click(screen.getByRole('button', { name: '안내 종료' }));
    expect(await screen.findByRole('heading', { name: '오늘 길안내' })).toBeInTheDocument();
    await waitFor(() => expect(rows()[0]).toHaveTextContent('길안내 종료'));
    expect(screen.queryByText(/도착/)).not.toBeInTheDocument();
    expect(mockExecutions.snapshot().find((item) => item.id === commute.id)?.status).toBe('succeeded');
  });

  it('returns to the car today list when the driver declines and shows the cancelled run', async () => {
    const user = userEvent.setup();
    renderPage('car');
    await screen.findByRole('heading', { name: '회사로 길안내를 시작할까요?' });
    expect(screen.queryByRole('button', { name: '나중에' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '오늘은 안 할게요' }));
    expect(await screen.findByRole('heading', { name: '오늘 길안내' })).toBeInTheDocument();
    await waitFor(() => expect(rows()[0]).toHaveTextContent('취소'));
    expect(screen.getByTestId('alert-card')).toHaveTextContent('세차한 지 3개월이 지났어요');
  });

  it('offers a retry for failed executions on the car only inside the retry window', async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    const failed: Execution = { ...commute, status: 'failed', allowed: { snooze: false, cancel: true, retry: true, confirmNow: false } };
    const { unmount } = render(<CarTodayView executions={[failed]} alerts={[]} commands={{ ...noop, retry }} />);
    expect(screen.getByTestId('execution-row')).toHaveTextContent('실패');
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(retry).toHaveBeenCalledWith(failed);
    unmount();
    render(<CarTodayView executions={[{ ...failed, allowed: { ...failed.allowed, retry: false } }]} alerts={[]} commands={noop} />);
    expect(screen.queryByRole('button', { name: '다시 시도' })).not.toBeInTheDocument();
    cleanup();
    render(<CarTodayView executions={[]} alerts={[]} commands={noop} />);
    expect(screen.getByText('오늘 예정된 길안내가 없어요')).toBeInTheDocument();
  });

  it('shows the long-cycle alert on the car only after the guidance prompt is handled', async () => {
    const user = userEvent.setup();
    renderPage('car');
    await screen.findByRole('heading', { name: '회사로 길안내를 시작할까요?' });
    expect(screen.queryByTestId('alert-card')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '오늘은 안 할게요' }));
    expect(await screen.findByTestId('alert-card')).toHaveTextContent('세차한 지 3개월이 지났어요');
    await user.click(screen.getByRole('button', { name: '다음에' }));
    expect(await screen.findByText(/에 다시 알려드려요\./)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('alert-card')).not.toBeInTheDocument());
  });

  it('resolves an alert from the phone through the mock-only visit confirmation', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId('alert-card');
    await user.click(screen.getByRole('button', { name: '다녀왔어요' }));
    expect(await screen.findByText(/확인했어요/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('alert-card')).not.toBeInTheDocument());
    expect(mockExecutions.snapshot().find((item) => item.id === 'execution-carwash')?.status).toBe('succeeded');
  });
});
