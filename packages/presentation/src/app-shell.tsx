import { Component, createContext, useContext, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { cn } from './lib/utils';
import { BackIcon } from './icons';
import type { FeatureEntry } from './registry';
import { ErrorState } from './components/states';

function subscribe(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

export class ScreenBoundary extends Component<{ children: ReactNode; title?: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <ErrorState title={this.props.title ?? '화면을 표시하지 못했어요'} onRetry={() => this.setState({ failed: false })} /> : this.props.children;
  }
}

const FeatureSubPathContext = createContext('');
export const useFeatureSubPath = () => useContext(FeatureSubPathContext);

function matchRoute(features: FeatureEntry[], path = '') {
  const active = features.filter((feature) => path === feature.path || path.startsWith(`${feature.path}/`))
    .reduce<FeatureEntry | undefined>((best, feature) => (feature.path.length > (best?.path.length ?? 0) ? feature : best), undefined);
  return { active, subPath: active ? path.slice(active.path.length) : '' };
}

// The shell scrolls inside main, so the browser cannot restore positions on back and forward by itself.
function useScrollMemory(main: RefObject<HTMLElement | null>, path?: string) {
  const positions = useRef(new Map<string, number>());
  const entry = useRef('');
  useLayoutEffect(() => {
    const state = window.history.state as { scrollEntry?: string } | null;
    entry.current = state?.scrollEntry ?? Math.random().toString(36).slice(2);
    // An empty hash shows the first feature; naming it keeps one path from spanning two history entries.
    const url = path && window.location.hash.length < 2 ? `#${path}` : undefined;
    if (!state?.scrollEntry || url) window.history.replaceState({ ...state, scrollEntry: entry.current }, '', url);
    if (main.current) main.current.scrollTop = positions.current.get(entry.current) ?? 0;
  }, [main, path]);
  return () => { if (main.current) positions.current.set(entry.current, main.current.scrollTop); };
}

function BrandMark({ mark }: { mark?: string }) {
  return <>
    {mark && <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md bg-white"><img src={mark} alt="" className="size-7 object-contain" /></span>}
    <span className="font-bold tracking-[.12em]">RUPLE</span>
  </>;
}

const iconLinkClass = 'inline-flex size-[var(--control-height-sm)] shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground motion-reduce:transition-none';

function MenuLink({ feature, current }: { feature: FeatureEntry; current: boolean }) {
  const Icon = feature.icon;
  return <a href={`#${feature.path}`} aria-current={current ? 'page' : undefined}
    className={cn('flex min-h-[var(--nav-item-height)] min-w-0 flex-col items-center justify-center gap-1 rounded-md px-1 text-[length:var(--nav-font-size)] font-medium transition-colors motion-reduce:transition-none',
      current ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-secondary hover:text-foreground')}>
    {Icon && <Icon className="size-[var(--nav-icon-size)] shrink-0" />}
    <span className="whitespace-nowrap">{feature.label}</span>
  </a>;
}

// One shell for both devices: portrait windows keep the menu at the bottom, landscape windows move it to a left rail.
export function AppShell({ features, brandMark }: { features: FeatureEntry[]; brandMark?: string }) {
  const path = useSyncExternalStore(subscribe,
    () => window.location.hash.slice(1) || features[0]?.path,
    () => features[0]?.path);
  const { active, subPath } = matchRoute(features, path);
  const main = useRef<HTMLElement>(null);
  const previous = useRef(path);
  const rememberScroll = useScrollMemory(main, path);
  useEffect(() => {
    if (previous.current !== path) main.current?.focus({ preventScroll: true });
    previous.current = path;
  }, [path]);
  const home = `#${features[0]?.path ?? '/'}`;
  const utilities = features.filter((feature) => feature.navigation === 'utility');
  const parent = active && subPath ? `#${active.path}${subPath.replace(/\/[^/]*$/, '')}` : undefined;
  return <div className="grid h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] landscape:grid-cols-[var(--rail-width)_minmax(0,1fr)] landscape:grid-rows-[auto_minmax(0,1fr)]">
    <a href="#main-content" onClick={(event) => { event.preventDefault(); main.current?.focus(); }} className="sr-only z-50 rounded-md bg-primary p-3 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3">본문으로 건너뛰기</a>
    <header className={cn('flex min-h-[var(--top-bar-height)] min-w-0 items-center justify-between gap-3 border-b bg-card px-[var(--page-space)] landscape:col-start-2 landscape:row-start-1', !parent && 'landscape:hidden')}>
      {parent
        ? <div className="flex min-w-0 items-center gap-2">
          <a href={parent} aria-label="뒤로" className={iconLinkClass}><BackIcon className="size-[var(--nav-icon-size)]" /></a>
          <p className="truncate text-lg font-semibold">{active?.label}</p>
        </div>
        : <a href={home} aria-label="루플레 홈" className="inline-flex min-w-0 items-center gap-3 text-lg text-foreground"><BrandMark mark={brandMark} /></a>}
      <div className="flex shrink-0 items-center gap-1 landscape:hidden">
        {utilities.map(({ id, path: href, label, icon: Icon }) => <a key={id} href={`#${href}`} aria-label={label}
          aria-current={active?.id === id ? 'page' : undefined} className={iconLinkClass}>
          {Icon ? <Icon className="size-[var(--nav-icon-size)]" /> : label}
        </a>)}
      </div>
    </header>
    <nav aria-label="주요 메뉴" className="row-start-3 grid auto-cols-fr grid-flow-col gap-1 border-t bg-card p-1 landscape:col-start-1 landscape:row-span-2 landscape:row-start-1 landscape:flex landscape:flex-col landscape:overflow-y-auto landscape:border-t-0 landscape:border-r landscape:p-2">
      <a href={home} aria-label="루플레 홈" className="hidden flex-col items-center gap-1 py-2 text-[length:var(--nav-font-size)] text-foreground landscape:[@media(min-height:32rem)]:flex"><BrandMark mark={brandMark} /></a>
      {features.filter(({ navigation = 'main' }) => navigation === 'main').map((feature) => <MenuLink key={feature.id} feature={feature} current={active?.id === feature.id} />)}
      <div className="mt-auto hidden gap-1 landscape:grid">
        {utilities.map((feature) => <MenuLink key={feature.id} feature={feature} current={active?.id === feature.id} />)}
      </div>
    </nav>
    <main id="main-content" ref={main} tabIndex={-1} onScroll={rememberScroll} className="row-start-2 min-h-0 min-w-0 overflow-y-auto overscroll-contain -outline-offset-2 landscape:col-start-2">
      <div className="@container mx-auto max-w-[var(--content-width)] px-[var(--page-space)] py-6">
        {active ? <FeatureSubPathContext value={subPath}><ScreenBoundary key={path}><active.Component /></ScreenBoundary></FeatureSubPathContext>
          : <ErrorState title="화면을 찾을 수 없어요" message="메뉴에서 이동할 화면을 선택해주세요." />}
      </div>
    </main>
  </div>;
}

// Login and device pairing render here, outside the shell and its menus.
export function BareLayout({ brandMark, children }: { brandMark?: string; children: ReactNode }) {
  return <div className="fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-background">
    <main className="mx-auto grid min-h-full max-w-xl content-center gap-6 px-[var(--page-space)] py-6">
      <p className="inline-flex items-center gap-3 text-xl text-foreground"><BrandMark mark={brandMark} /></p>
      {children}
    </main>
  </div>;
}
