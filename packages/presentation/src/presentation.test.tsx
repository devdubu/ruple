// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FormEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppShell, AsyncContent, BareLayout, Button, DeviceProvider, Dialog, DialogContent,
  DialogDescription, DialogTitle, DialogTrigger, HomeCard, HomeHero, HomeIcon, InputField, RouteMap, ThemeSelect, createHomeFeature, createSettingsFeature,
  defineFeatures, useFeatureSubPath, validateFeatureMetadata, ThemeProvider, type FeatureEntry, type HomeCardEntry,
} from './index';

afterEach(cleanup);
beforeEach(() => window.history.replaceState({}, '', '/'));

describe('accessible common components', () => {
  it('associates labels, help and validation errors with inputs', () => {
    render(<InputField label="이름" hint="입력 도움말" error="이름을 입력해주세요" required />);
    const input = screen.getByRole('textbox', { name: '이름' });
    expect(input).toBeRequired();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('입력 도움말 이름을 입력해주세요');
  });

  it('does not submit forms by default or invoke pending actions', async () => {
    const user = userEvent.setup();
    const submit = vi.fn((event: FormEvent) => event.preventDefault());
    const action = vi.fn();
    render(<form onSubmit={submit}><Button>기본 동작</Button><Button pending onClick={action}>처리 중</Button></form>);
    await user.click(screen.getByRole('button', { name: '기본 동작' }));
    await user.click(screen.getByRole('button', { name: '처리 중' }));
    expect(submit).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '처리 중' })).toHaveAttribute('aria-busy', 'true');
  });

  it('names dialogs, applies the device profile to portals and restores focus on Escape', async () => {
    const user = userEvent.setup();
    render(<ThemeProvider><DeviceProvider device="car"><Dialog><DialogTrigger asChild><Button>열기</Button></DialogTrigger>
      <DialogContent><DialogTitle>내용 확인</DialogTitle><DialogDescription>입력을 확인합니다.</DialogDescription><InputField label="메모" /></DialogContent>
    </Dialog></DeviceProvider></ThemeProvider>);
    const trigger = screen.getByRole('button', { name: '열기' });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: '내용 확인' });
    expect(dialog).toHaveAttribute('data-device', 'car');
    expect(screen.getByRole('textbox', { name: '메모' })).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it('keeps existing data visible when background refresh fails', () => {
    render(<AsyncContent data={['이전 내용']} isPending={false} isError onRetry={() => {}}>
      {(data) => <p>{data.join(', ')}</p>}
    </AsyncContent>);
    expect(screen.getByText('이전 내용')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('최신 정보를 확인하지 못했어요');
  });

  it('distinguishes loading, offline and confirmed empty data', () => {
    const { rerender } = render(<AsyncContent data={undefined} isPending isError={false}>{() => null}</AsyncContent>);
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    rerender(<AsyncContent data={undefined} isPending isError={false} fetchStatus="paused">{() => null}</AsyncContent>);
    expect(screen.getByRole('alert')).toHaveTextContent('연결을 확인해주세요');
    rerender(<AsyncContent data={[]} isPending={false} isError={false} isEmpty={(data) => !data.length}>{() => null}</AsyncContent>);
    expect(screen.getByRole('status')).toHaveTextContent('아직 표시할 내용이 없어요');
  });
});

describe('feature registry and routing', () => {
  const fixtures = JSON.parse(readFileSync('contracts/presentation/feature-v1.examples.json', 'utf8'));
  const features = [
    { id: 'first', path: '/first', label: '첫 화면', Component: () => <h1>첫 화면 내용</h1> },
    { id: 'second', path: '/second', label: '다음 화면', Component: () => <h1>다음 화면 내용</h1> },
  ];
  it('accepts and rejects canonical metadata examples and prevents duplicate routes', () => {
    for (const example of fixtures.valid) expect(validateFeatureMetadata(example.value)).toBe(true);
    for (const example of fixtures.invalid) expect(validateFeatureMetadata(example.value)).toBe(false);
    expect(() => defineFeatures([features[0], { ...features[1], path: '/first' }])).toThrow('duplicate');
    expect(() => defineFeatures([features[0], { ...features[1], id: 'first' }])).toThrow('duplicate');
  });
  it('loads deep links, focuses the main region on navigation and handles unknown routes', async () => {
    window.location.hash = '/second';
    render(<AppShell features={features} />);
    expect(screen.getByRole('heading', { name: '다음 화면 내용' })).toBeVisible();
    window.location.hash = '/first';
    fireEvent(window, new HashChangeEvent('hashchange'));
    await waitFor(() => expect(screen.getByRole('heading', { name: '첫 화면 내용' })).toBeVisible());
    expect(screen.getByRole('main')).toHaveFocus();
    window.location.hash = '/unknown';
    fireEvent(window, new HashChangeEvent('hashchange'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('화면을 찾을 수 없어요'));
  });
  it('rejects unknown menu placement and invalid icons while keeping them outside the metadata contract', () => {
    const invalid = [{ ...features[0], navigation: 'side' }, { ...features[0], icon: 'home' },
      { ...features[0], icon: {} }, { ...features[0], icon: null }, { ...features[0], icon: <HomeIcon /> }];
    for (const value of invalid) expect(() => defineFeatures([value as unknown as FeatureEntry])).toThrow('feature registration');
    const entry: FeatureEntry = { ...features[0], navigation: 'none', icon: () => null };
    expect(defineFeatures([entry])).toEqual([entry]);
    expect(defineFeatures([{ ...entry, icon: HomeIcon }])).toHaveLength(1);
    expect(validateFeatureMetadata({ id: 'first', path: '/first', label: '첫 화면', navigation: 'none' })).toBe(false);
  });
});

describe('app shell', () => {
  const Detail = () => <h1>세부 경로: {useFeatureSubPath() || '없음'}</h1>;
  const features: FeatureEntry[] = [
    { id: 'first', path: '/first', label: '첫 화면', Component: () => <h1>첫 화면 내용</h1> },
    { id: 'list', path: '/list', label: '목록', Component: Detail },
    { id: 'nested', path: '/list/nested', label: '중첩', navigation: 'none', Component: () => <h1>중첩 화면</h1> },
    { id: 'hidden', path: '/hidden', label: '숨은 화면', navigation: 'none', Component: () => <h1>숨은 화면 내용</h1> },
    { id: 'utility', path: '/utility', label: '도구', navigation: 'utility', Component: () => <h1>도구 내용</h1> },
  ];
  const menu = () => screen.getByRole('navigation', { name: '주요 메뉴' });

  it('routes sub paths to the longest match and links back one level', async () => {
    window.location.hash = '/list/a/b';
    render(<AppShell features={features} />);
    expect(screen.getByRole('heading', { name: '세부 경로: /a/b' })).toBeVisible();
    expect(screen.getByRole('link', { name: '뒤로' })).toHaveAttribute('href', '#/list/a');
    window.location.hash = '/list/nested/item';
    fireEvent(window, new HashChangeEvent('hashchange'));
    await waitFor(() => expect(screen.getByRole('heading', { name: '중첩 화면' })).toBeVisible());
    expect(screen.getByRole('link', { name: '뒤로' })).toHaveAttribute('href', '#/list/nested');
    window.location.hash = '/listing';
    fireEvent(window, new HashChangeEvent('hashchange'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('화면을 찾을 수 없어요'));
    expect(screen.queryByRole('link', { name: '뒤로' })).not.toBeInTheDocument();
  });
  it('keeps the current menu on sub paths and leaves unlisted screens out of the menu', () => {
    window.location.hash = '/list/a';
    render(<AppShell features={features} />);
    expect(within(menu()).getByRole('link', { name: '목록' })).toHaveAttribute('aria-current', 'page');
    expect(within(menu()).queryByRole('link', { name: '숨은 화면' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: '도구' }).map((link) => link.getAttribute('href'))).toEqual(['#/utility', '#/utility']);
  });
  it('starts each new history entry at the top of main and focuses without scrolling', async () => {
    window.location.hash = '/first';
    render(<AppShell features={features} />);
    const main = screen.getByRole('main');
    const focus = vi.spyOn(main, 'focus');
    main.scrollTop = 400;
    fireEvent.scroll(main);
    window.location.hash = '/list';
    fireEvent(window, new HashChangeEvent('hashchange'));
    await waitFor(() => expect(screen.getByRole('heading', { name: '세부 경로: 없음' })).toBeVisible());
    expect(main.scrollTop).toBe(0);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });
  it('names the first screen in the address and keeps the current history state', () => {
    window.history.replaceState({ kept: true }, '', '/');
    render(<AppShell features={features} />);
    expect(window.location.hash).toBe('#/first');
    expect(window.history.state).toMatchObject({ kept: true, scrollEntry: expect.any(String) });
  });
  it('renders screens outside the shell without its menus', () => {
    render(<BareLayout><p>로그인 자리</p></BareLayout>);
    expect(screen.getByRole('main')).toHaveTextContent('로그인 자리');
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });
  it('offers the theme and unlisted screens in settings', () => {
    const { Component, navigation } = createSettingsFeature(features);
    expect(navigation).toBe('utility');
    render(<ThemeProvider><Component /></ThemeProvider>);
    expect(screen.getByRole('combobox', { name: '화면 테마' })).toBeVisible();
    expect(screen.getByRole('link', { name: '숨은 화면' })).toHaveAttribute('href', '#/hidden');
    expect(screen.queryByRole('link', { name: '첫 화면' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '출처 전문' })).toHaveAttribute('href', 'licenses/car-concept-CC-BY-4.0.txt');
  });
  it('applies the resolved theme to the document and clears it on unmount', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<ThemeProvider defaultMode="dark"><ThemeSelect /></ThemeProvider>);
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    await user.selectOptions(screen.getByRole('combobox', { name: '화면 테마' }), 'light');
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    unmount();
    expect(document.documentElement).not.toHaveAttribute('data-theme');
  });
});

describe('common home', () => {
  const card = (title: string) => () => <HomeCard title={title} status="연결 전" description="설명" href="#/first" actionLabel={`${title} 열기`} />;
  const page = (id: string, homeCards: HomeCardEntry[]) => (
    { id, path: `/${id}`, label: id, Component: () => <h1>{id}</h1>, homeCards });
  const route = [[127.1, 37.4], [127.05, 37.45], [127.03, 37.5]] as const;
  const Hero = () => <HomeHero title="다음 이동" status="시험 자료" time="08:10" detail="회사까지" days={[true, false, false, false, false, false, false]}
    route={route} routeLabel="경로 지도" href="#/first" actionLabel="루틴 열기" />;
  const noWebGL = () => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

  it('draws a route sketch without WebGL and names the map', async () => {
    const getContext = noWebGL();
    render(<RouteMap route={route} label="경로 지도" />);
    const map = screen.getByRole('figure', { name: '경로 지도' });
    await waitFor(() => expect(map).toHaveAttribute('data-map-state', 'fallback'));
    expect(map.querySelectorAll('circle')).toHaveLength(2);
    expect(map.querySelector('polyline')?.getAttribute('points')?.split(' ')).toHaveLength(3);
    expect(within(map).queryByRole('link')).not.toBeInTheDocument();
    getContext.mockRestore();
  });
  it('places the hero with the map, keeps other cards and marks test data', () => {
    const getContext = noWebGL();
    const { Component } = createHomeFeature([page('mixed', [
      { id: 'other-card', order: 1, Component: card('다른 카드') },
      { id: 'hero-card', order: 2, hero: true, Component: Hero },
    ])]);
    render(<Component />);
    expect(screen.getByRole('heading', { level: 1, name: '오늘의 이동' })).toBeVisible();
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual(['다음 이동', '다른 카드']);
    expect(screen.getByText('시험 자료')).toBeVisible();
    expect(screen.getByRole('figure', { name: '경로 지도' })).toBeVisible();
    expect(screen.getByRole('img', { name: '반복 요일 월' })).toBeVisible();
    expect(document.querySelector('main img, img')).toBeNull();
    getContext.mockRestore();
  });
  it('shows the vehicle only on the car profile and turns car cards into single links', () => {
    const getContext = noWebGL();
    const Card = card('카드');
    render(<DeviceProvider device="car"><Hero /><Card /></DeviceProvider>);
    expect(document.querySelector('img')).toHaveAttribute('alt', '');
    expect(screen.getByRole('link', { name: '카드 연결 전' })).toHaveAttribute('href', '#/first');
    expect(screen.queryByText('설명')).not.toBeInTheDocument();
    getContext.mockRestore();
  });
  it('allows one hero and rejects other hero values', () => {
    const entry = { order: 1, hero: true, Component: Hero };
    expect(() => defineFeatures([page('one', [{ ...entry, id: 'a' }]), page('two', [{ ...entry, id: 'b' }])])).toThrow('home card');
    expect(() => defineFeatures([page('one', [{ ...entry, id: 'a', hero: 'yes' } as unknown as HomeCardEntry])])).toThrow('home card');
    expect(defineFeatures([page('one', [{ ...entry, id: 'a' }, { id: 'b', order: 2, hero: false, Component: Hero }])])).toHaveLength(1);
  });

  it('shows feature cards by order and keeps the metadata contract unchanged', () => {
    const features = [page('late', [{ id: 'late-card', order: 20, Component: card('나중 카드') }]),
      page('early', [{ id: 'early-card', order: 10, Component: card('먼저 카드') }])];
    const home = createHomeFeature(features);
    const { Component, homeCards, icon, ...metadata } = home;
    expect(validateFeatureMetadata(metadata)).toBe(true);
    expect(validateFeatureMetadata({ ...metadata, homeCards: [] })).toBe(false);
    expect(homeCards).toBeUndefined();
    expect(icon).toBeDefined();
    render(<Component />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual(['먼저 카드', '나중 카드']);
    expect(screen.getAllByText('연결 전')).toHaveLength(2);
    expect(screen.getByRole('link', { name: '먼저 카드 열기' })).toHaveAttribute('href', '#/first');
  });
  it('keeps other cards when one card fails and recovers the failed card on retry', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let healthy = false;
    const recovering = () => {
      if (!healthy) throw new Error('card failed');
      return <p>복구된 카드</p>;
    };
    const { Component } = createHomeFeature([page('mixed', [
      { id: 'broken-card', order: 1, Component: recovering },
      { id: 'working-card', order: 2, Component: card('정상 카드') },
    ])]);
    render(<Component />);
    expect(screen.getByRole('alert')).toHaveTextContent('이 카드를 표시하지 못했어요');
    expect(screen.getByRole('heading', { name: '정상 카드' })).toBeVisible();
    healthy = true;
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(screen.getByText('복구된 카드')).toBeVisible();
    consoleError.mockRestore();
  });
  it('shows an empty state without cards and rejects invalid card registration', () => {
    const { Component } = createHomeFeature([page('plain', [])]);
    render(<Component />);
    expect(screen.getByRole('status')).toHaveTextContent('표시할 카드가 없어요');
    const entry = { id: 'same-card', order: 1, Component: card('카드') };
    expect(() => defineFeatures([page('one', [entry]), page('two', [entry])])).toThrow('home card');
    const invalid = [{ ...entry, id: 'Bad Id' }, { ...entry, id: 'x'.repeat(49) }, { ...entry, id: undefined },
      { ...entry, order: Number.NaN }, { ...entry, order: Number.POSITIVE_INFINITY }, { ...entry, Component: undefined }];
    for (const value of invalid) {
      expect(() => defineFeatures([page('bad', [value as unknown as HomeCardEntry])])).toThrow('home card');
    }
  });
});
