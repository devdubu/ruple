// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouteMap, ThemeProvider, ThemeSelect } from './index';

class FakeMap {
  static instances: FakeMap[] = [];
  handlers = new Map<string, (event?: object) => void>();
  layers: string[] = [];
  textFields: string[] = [];
  removed = false;
  isLoaded = false;
  constructor(public options: { style: string; container: HTMLElement; fitBoundsOptions?: { padding: object } }) { FakeMap.instances.push(this); }
  on(name: string, handler: (event?: object) => void) { this.handlers.set(name, handler); return this; }
  emit(name: string, event: object = {}) {
    if (name === 'load') this.isLoaded = true;
    this.handlers.get(name)?.(event);
  }
  loaded() { return this.isLoaded; }
  remove() { this.removed = true; }
  getStyle() { return { layers: [{ id: 'label', type: 'symbol', layout: { 'text-field': '{name}' } }, { id: 'land', type: 'fill' }] }; }
  getSource() { return {}; }
  setLayoutProperty(id: string) { this.textFields.push(id); }
  addSource() {}
  addLayer({ id }: { id: string }) { this.layers.push(id); }
}

vi.mock('maplibre-gl', () => ({ Map: FakeMap, setWorkerUrl: vi.fn() }));

const route = [[127.1, 37.4], [127.05, 37.45], [127.03, 37.5]] as const;
const figure = () => screen.getByRole('figure', { name: '경로' });
const latestMap = () => FakeMap.instances[FakeMap.instances.length - 1];
const mapped = () => waitFor(() => expect(FakeMap.instances.length).toBeGreaterThan(0));

beforeEach(() => {
  FakeMap.instances = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as RenderingContext);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('RouteMap', () => {
  it('draws the route, buildings and Korean labels, then credits the map data', async () => {
    render(<RouteMap route={route} label="경로" view="arrival" />);
    await mapped();
    expect(figure()).toHaveAttribute('data-map-state', 'loading');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    act(() => latestMap().emit('load'));
    expect(figure()).toHaveAttribute('data-map-state', 'ready');
    expect(latestMap().layers).toEqual(['ruple-buildings', 'ruple-route-glow', 'ruple-route-line', 'ruple-route-ends']);
    expect(latestMap().textFields).toEqual(['label']);
    expect(screen.getByRole('link', { name: '© OpenStreetMap' })).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
  });
  it('keeps the whole route clear of the edges the layout names', async () => {
    render(<><style>{'.covered { --map-inset-top: 84px; --map-inset-bottom: 88px; }'}</style><RouteMap route={route} label="경로" className="covered" /></>);
    await mapped();
    expect(latestMap().options.fitBoundsOptions?.padding).toMatchObject({ top: 100, bottom: 104 });
  });
  it('uses the plain margin when the layout covers nothing', async () => {
    render(<RouteMap route={route} label="경로" />);
    await mapped();
    expect(latestMap().options.fitBoundsOptions?.padding).toMatchObject({ top: 16, bottom: 16 });
  });
  it('creates one map under StrictMode double effects', async () => {
    render(<StrictMode><RouteMap route={route} label="경로" /></StrictMode>);
    await mapped();
    await act(async () => { await import('maplibre-gl'); });
    expect(FakeMap.instances).toHaveLength(1);
    expect(latestMap().removed).toBe(false);
  });
  it('gives the map a container with real height and hides its canvas from assistive technology', async () => {
    render(<RouteMap route={route} label="경로" />);
    await mapped();
    const { container } = latestMap().options;
    expect(container).toHaveClass('size-full');
    expect(container.parentElement).toHaveClass('absolute');
    expect(container.parentElement).toHaveAttribute('aria-hidden', 'true');
  });
  it('falls back for good when the style or source fails, even if load fires later', async () => {
    render(<RouteMap route={route} label="경로" />);
    await mapped();
    act(() => latestMap().emit('error', { sourceId: 'openmaptiles' }));
    expect(figure()).toHaveAttribute('data-map-state', 'fallback');
    act(() => latestMap().emit('load'));
    expect(figure()).toHaveAttribute('data-map-state', 'fallback');
    expect(latestMap().layers).toEqual([]);
  });
  it('ignores a few failed tiles and later errors', async () => {
    render(<RouteMap route={route} label="경로" />);
    await mapped();
    act(() => latestMap().emit('error', { tile: {} }));
    act(() => latestMap().emit('data', { tile: {} }));
    expect(figure()).toHaveAttribute('data-map-state', 'loading');
    act(() => latestMap().emit('load'));
    act(() => latestMap().emit('error', {}));
    expect(figure()).toHaveAttribute('data-map-state', 'ready');
  });
  it('falls back instead of showing an empty map when every tile failed', async () => {
    render(<RouteMap route={route} label="경로" />);
    await mapped();
    act(() => latestMap().emit('error', { tile: {} }));
    act(() => latestMap().emit('data', { dataType: 'source' }));
    act(() => latestMap().emit('load'));
    expect(figure()).toHaveAttribute('data-map-state', 'fallback');
    expect(latestMap().layers).toEqual([]);
  });
  it('returns to the sketch when the WebGL context is lost', async () => {
    render(<RouteMap route={route} label="경로" />);
    await mapped();
    act(() => latestMap().emit('load'));
    act(() => latestMap().emit('webglcontextlost'));
    expect(figure()).toHaveAttribute('data-map-state', 'fallback');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
  it('removes the map on unmount and creates none when unmounted during the lazy import', async () => {
    const { unmount } = render(<RouteMap route={route} label="경로" />);
    await mapped();
    const map = latestMap();
    unmount();
    expect(map.removed).toBe(true);
    FakeMap.instances = [];
    const early = render(<RouteMap route={route} label="경로" />);
    early.unmount();
    await act(async () => { await import('maplibre-gl'); });
    expect(FakeMap.instances).toEqual([]);
  });
  it('rebuilds the map with the matching style when the theme changes', async () => {
    const user = (await import('@testing-library/user-event')).default.setup();
    render(<ThemeProvider defaultMode="light"><ThemeSelect /><RouteMap route={route} label="경로" /></ThemeProvider>);
    await mapped();
    const light = latestMap();
    expect(light.options.style).toContain('/positron');
    await user.selectOptions(screen.getByRole('combobox', { name: '화면 테마' }), 'dark');
    await waitFor(() => expect(latestMap().options.style).toContain('/dark'));
    expect(light.removed).toBe(true);
  });
  it('keeps the same map across parent rerenders', async () => {
    function Host() {
      const [count, setCount] = useState(0);
      return <><button onClick={() => setCount(count + 1)}>{count}</button><RouteMap route={route} label="경로" /></>;
    }
    render(<Host />);
    await mapped();
    act(() => screen.getByRole('button').click());
    expect(FakeMap.instances).toHaveLength(1);
  });
  it('tolerates routes without two distinct points', () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    const consoleError = vi.spyOn(console, 'error');
    render(<><RouteMap route={[[127, 37]]} label="한 점" /><RouteMap route={[]} label="빈 경로" /></>);
    expect(screen.getByRole('figure', { name: '한 점' }).querySelectorAll('circle')).toHaveLength(2);
    expect(screen.getByRole('figure', { name: '빈 경로' }).querySelector('svg')).toBeNull();
    expect(consoleError).not.toHaveBeenCalled();
  });
});
