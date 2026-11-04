// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DeviceProvider, ThemeProvider } from '@ruple/presentation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CarTodayView, InteractionPage, TodayExecutions } from './index';
import { nextStatus, sampleExecution } from './sample-data';
import { alertActions } from './alert-store';

afterEach(() => { cleanup(); alertActions.reset(); });

describe('execution status mockup', () => {
  it('walks the execution states in order and stops at the end', () => {
    expect(nextStatus('requested')).toBe('accepted');
    expect(nextStatus('in_progress')).toBe('succeeded');
    expect(nextStatus('succeeded')).toBeNull();
    expect(nextStatus('unconfirmed')).toBeNull();
  });

  it('shows an empty state when nothing is planned today', () => {
    render(<TodayExecutions executions={[]} />);
    expect(screen.getByText('오늘 예정된 실행이 없어요')).toBeInTheDocument();
    expect(screen.queryByTestId('today-list')).not.toBeInTheDocument();
  });

  it('opens the past executions on demand', async () => {
    const user = userEvent.setup();
    render(<InteractionPage />);
    await user.click(screen.getByRole('button', { name: '지난 실행 펼치기' }));
    expect(screen.getAllByTestId('past-row')).toHaveLength(3);
    expect(screen.getByText('확인 안 됨')).toBeInTheDocument();
    expect(screen.getByText('실패')).toBeInTheDocument();
  });

  it('lists today with the active timeline and keeps planned runs on one line', () => {
    render(<InteractionPage />);
    expect(screen.getByText('세차한 지 3개월이 지났어요')).toBeInTheDocument();
    const rows = screen.getAllByTestId('execution-row');
    expect(rows[0]).toHaveTextContent('07:30');
    expect(rows[0]).toHaveTextContent('회사까지 길안내');
    expect(within(rows[0]).getByRole('listitem', { current: 'step' })).toHaveTextContent('차량 전달 대기');
    expect(rows[1]).toHaveTextContent('18:30');
    expect(rows[1]).toHaveTextContent('예정');
    expect(within(rows[1]).queryByRole('list')).not.toBeInTheDocument();
    expect(screen.getByText('지난 실행 3건')).toBeInTheDocument();
    expect(screen.queryByText('확인 안 됨')).not.toBeInTheDocument();
  });

  it('never calls the end of navigation an arrival', () => {
    render(<TodayExecutions executions={[{ ...sampleExecution, status: 'in_progress' }]} />);
    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('내비가 안내를 시작했어요');
    cleanup();
    render(<TodayExecutions executions={[{ ...sampleExecution, status: 'succeeded' }]} />);
    expect(screen.getByTestId('execution-row')).toHaveTextContent('길안내 종료');
    expect(screen.queryByText(/도착/)).not.toBeInTheDocument();
  });

  it('renders the car confirmation and starts navigation with one tap', async () => {
    const user = userEvent.setup();
    render(<DeviceProvider device="car"><InteractionPage /></DeviceProvider>);
    expect(screen.getByRole('heading', { name: '회사로 길안내를 시작할까요?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '길안내 시작' }));
    expect(screen.getByRole('heading', { name: '회사로 안내 중' })).toBeInTheDocument();
    expect(screen.getByText('길안내 중')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.getByRole('heading', { name: '오늘 길안내' })).toBeInTheDocument();
    expect(screen.getAllByTestId('execution-row')).toHaveLength(2);
    expect(screen.getAllByTestId('execution-row')[0]).toHaveTextContent('길안내 중');
  });

  it('returns to the car today list when the driver postpones', async () => {
    const user = userEvent.setup();
    render(<DeviceProvider device="car"><InteractionPage /></DeviceProvider>);
    await user.click(screen.getByRole('button', { name: '나중에' }));
    expect(screen.getByRole('heading', { name: '오늘 길안내' })).toBeInTheDocument();
    expect(screen.getAllByTestId('execution-row')[0]).toHaveTextContent('예정');
    expect(screen.getByTestId('alert-card')).toHaveTextContent('세차한 지 3개월이 지났어요');
  });

  it('offers a retry for failed executions on the car and shows an empty state', async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    const failed = { ...sampleExecution, status: 'failed' as const, reportedAt: { failed: '2026-11-03T07:31:00+09:00' } };
    const { unmount } = render(<CarTodayView executions={[failed]} onRetry={retry} />);
    expect(screen.getByTestId('execution-row')).toHaveTextContent('실패');
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(retry).toHaveBeenCalledWith(failed.id);
    unmount();
    render(<CarTodayView executions={[]} onRetry={retry} />);
    expect(screen.getByText('오늘 예정된 길안내가 없어요')).toBeInTheDocument();
  });

  it('shows the long-cycle alert on the car only after the guidance prompt is handled', async () => {
    const user = userEvent.setup();
    render(<ThemeProvider><DeviceProvider device="car"><InteractionPage /></DeviceProvider></ThemeProvider>);
    expect(screen.queryByTestId('alert-card')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '나중에' }));
    expect(screen.getByTestId('alert-card')).toHaveTextContent('세차한 지 3개월이 지났어요');
    await user.click(screen.getByRole('button', { name: '다음에' }));
    expect(screen.queryByTestId('alert-card')).not.toBeInTheDocument();
    expect(screen.getByText('7일 뒤에 다시 알려드려요.')).toBeInTheDocument();
  });

  it('resolves an alert from the phone and restarts the cycle from today', async () => {
    const user = userEvent.setup();
    render(<InteractionPage />);
    await user.click(screen.getByRole('button', { name: '다녀왔어요' }));
    expect(screen.queryByText('세차한 지 3개월이 지났어요')).not.toBeInTheDocument();
    expect(screen.getByText(/다음 알림은 .*쯤이에요./)).toBeInTheDocument();
  });
});
