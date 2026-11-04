// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DeviceProvider, ThemeProvider } from '@ruple/presentation';
import { afterEach, describe, expect, it } from 'vitest';
import { AutomationPage, ProposalPage } from './index';
import { formatSchedule, routineName } from './sample-data';
import { mockActions, nextRun } from './store';

afterEach(() => { cleanup(); mockActions.reset(); });
const renderRoutines = () => render(<ThemeProvider><AutomationPage /></ThemeProvider>);
const dialog = () => within(screen.getAllByRole('dialog').at(-1) as HTMLElement);

describe('routine management mockup', () => {
  it('formats weekday schedules', () => {
    expect(formatSchedule({ days: [1, 2, 3, 4, 5], time: '07:30' })).toBe('평일 07:30');
    expect(formatSchedule({ days: [6], time: '10:00' })).toBe('토 10:00');
  });

  it('names routines by place name and falls back to the address', () => {
    expect(routineName({ name: '헬스장', address: '서울특별시 시험구 시험로 3', category: 'OTHER', poiId: 'x' })).toBe('헬스장까지 길안내');
    expect(routineName({ name: '', address: '서울특별시 시험구 시험로 9', category: 'OTHER', poiId: 'y' })).toBe('서울특별시 시험구 시험로 9까지 길안내');
  });

  it('finds the next run strictly after the given moment', () => {
    const tuesday = new Date('2026-11-03T18:30:00+09:00');
    expect(nextRun({ days: [1, 3, 5], time: '21:00' }, tuesday)).toBe(new Date('2026-11-04T21:00:00+09:00').toISOString());
    expect(nextRun({ days: [1, 2, 3, 4, 5], time: '18:30' }, tuesday)).toBe(new Date('2026-11-04T18:30:00+09:00').toISOString());
  });

  it('moves an approved proposal into the routine list with the edited time', async () => {
    const user = userEvent.setup();
    render(<ThemeProvider><ProposalPage /><AutomationPage /></ThemeProvider>);
    expect(screen.getByRole('heading', { name: '회사까지 길안내' })).toBeInTheDocument();
    await user.click(screen.getByLabelText('출발 예정'));
    await user.click(dialog().getByRole('option', { name: '20' }));
    await user.click(dialog().getByRole('button', { name: '완료' }));
    await user.click(screen.getByRole('button', { name: '승인' }));
    expect(screen.getAllByText(/07:20 출발로 저장했어요/).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('proposal-card')).not.toBeInTheDocument();
    expect(screen.getByText('새 제안이 없어요')).toBeInTheDocument();
    expect(screen.getAllByTestId('routine-card')).toHaveLength(3);
    expect(screen.getAllByTestId('routine-card')[0]).toHaveTextContent('07:20');
  });

  it('adds a routine from the form with a default name', async () => {
    const user = userEvent.setup();
    renderRoutines();
    await user.click(screen.getByRole('button', { name: '루틴 추가' }));
    await user.click(dialog().getByRole('button', { name: /^목적지/ }));
    await user.click(dialog().getByRole('button', { name: /^회사/ }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: '목적지 선택' })).not.toBeInTheDocument());
    await user.click(dialog().getByRole('button', { name: '토' }));
    await user.click(dialog().getByRole('button', { name: '추가' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const first = screen.getAllByTestId('routine-card')[0];
    expect(first).toHaveTextContent('회사까지 길안내');
    expect(first).toHaveTextContent('월·화·수·목·금·토');
    expect(screen.getByText('회사까지 길안내 루틴을 추가했어요.')).toBeInTheDocument();
  });

  it('edits name, place, days and time together', async () => {
    const user = userEvent.setup();
    renderRoutines();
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
    const first = screen.getAllByTestId('routine-card')[0];
    expect(first).toHaveTextContent('퇴근');
    expect(first).toHaveTextContent('서울특별시 시험구 시험로 3');
    expect(first).toHaveTextContent('월·화·수·목');
    expect(first).toHaveTextContent('19:00');
  });

  it('skips the next run once', async () => {
    const user = userEvent.setup();
    renderRoutines();
    const before = screen.getAllByTestId('routine-card')[0].textContent;
    await user.click(screen.getAllByRole('button', { name: '건너뛰기' })[0]);
    expect(screen.getAllByTestId('routine-card')[0].textContent).not.toBe(before);
    expect(screen.getByText(/다음 실행을 한 번 건너뛰어요/)).toBeInTheDocument();
  });

  it('turns a routine off and on again with the switch', async () => {
    const user = userEvent.setup();
    renderRoutines();
    const toggle = screen.getAllByRole('switch')[0];
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(screen.getAllByTestId('routine-card')[0]).toHaveAttribute('data-status', 'inactive');
    expect(screen.getAllByTestId('routine-card')[0]).toHaveTextContent('꺼짐');
    expect(screen.getAllByRole('button', { name: '건너뛰기' })).toHaveLength(1);
    expect(screen.getByText('집까지 길안내 루틴을 껐어요.')).toBeInTheDocument();
    await user.click(screen.getAllByRole('switch')[0]);
    expect(screen.getAllByTestId('routine-card')[0]).toHaveAttribute('data-status', 'active');
    expect(screen.getAllByRole('button', { name: '건너뛰기' })).toHaveLength(2);
  });

  it('limits the car routine list to switches and skipping', async () => {
    const user = userEvent.setup();
    render(<DeviceProvider device="car"><AutomationPage /></DeviceProvider>);
    expect(screen.queryByRole('button', { name: '수정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '삭제' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '루틴 추가' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('switch')).toHaveLength(2);
    await user.click(screen.getAllByRole('button', { name: '건너뛰기' })[0]);
    expect(screen.getByText(/다음 실행을 한 번 건너뛰어요/)).toBeInTheDocument();
    await user.click(screen.getAllByRole('switch')[0]);
    expect(screen.getAllByTestId('routine-card')[0]).toHaveTextContent('꺼짐');
  });

  it('approves a proposal on the car with the proposed time', async () => {
    const user = userEvent.setup();
    render(<DeviceProvider device="car"><ProposalPage /><AutomationPage /></DeviceProvider>);
    expect(screen.queryByLabelText('출발 예정')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '승인' }));
    expect(screen.getAllByTestId('routine-card')).toHaveLength(3);
    expect(screen.getAllByTestId('routine-card')[0]).toHaveTextContent('07:30');
    expect(screen.getByText('새 제안이 없어요')).toBeInTheDocument();
  });

  it('removes a routine only after confirming in the dialog', async () => {
    const user = userEvent.setup();
    renderRoutines();
    await user.click(screen.getAllByRole('button', { name: '삭제' })[0]);
    await user.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.getAllByTestId('routine-card')).toHaveLength(2);
    await user.click(screen.getAllByRole('button', { name: '삭제' })[0]);
    await user.click(screen.getByRole('dialog').querySelector('button:last-of-type') as HTMLElement);
    expect(screen.getAllByTestId('routine-card')).toHaveLength(1);
    expect(screen.queryByText('집까지 길안내')).not.toBeInTheDocument();
  });
});
