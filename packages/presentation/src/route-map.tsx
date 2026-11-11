// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- every package that reaches this source must see the asset types
/// <reference path="./assets.d.ts" />
import { useEffect, useRef, useState } from 'react';
import type { Map as MapLibreMap, MapOptions } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { cn } from './lib/utils';
import { useResolvedTheme, type ResolvedTheme } from './theme';

export type RouteCoordinate = readonly [longitude: number, latitude: number];
export type RouteMapView = 'arrival' | 'overview';
type MapState = 'loading' | 'ready' | 'fallback';

const styleUrl = (theme: ResolvedTheme) => `https://tiles.openfreemap.org/styles/${theme === 'dark' ? 'dark' : 'positron'}`;
const routeMargin = 16;
let mapLibre: Promise<typeof import('maplibre-gl')> | undefined;
const loadMapLibre = () => (mapLibre ??= import('maplibre-gl'));

function supportsWebGL() {
  try { return Boolean(document.createElement('canvas').getContext('webgl2')); } catch { return false; }
}

// Faces the direction of travel so the route leads into the screen towards the destination.
function bearingOf(route: readonly RouteCoordinate[]) {
  const [[fromX, fromY], [toX, toY]] = [route[Math.max(0, route.length - 8)], route[route.length - 1]];
  return (Math.atan2((toX - fromX) * Math.cos(toY * Math.PI / 180), toY - fromY) * 180) / Math.PI;
}

function cameraFor(route: readonly RouteCoordinate[], view: RouteMapView, top: number, bottom: number): Partial<MapOptions> {
  if (view === 'arrival') return { center: [...route[route.length - 1]] as [number, number], zoom: 14.9, pitch: 60, bearing: bearingOf(route) };
  const [xs, ys] = [route.map(([x]) => x), route.map(([, y]) => y)];
  return {
    bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], pitch: 40,
    fitBoundsOptions: { padding: { top: top + routeMargin, bottom: bottom + routeMargin, left: routeMargin, right: routeMargin } },
  };
}

function addRoute(map: MapLibreMap, route: readonly RouteCoordinate[], view: RouteMapView, tokens: CSSStyleDeclaration) {
  const color = tokens.getPropertyValue('--pleos-informative-positive');
  for (const layer of map.getStyle().layers) {
    if (layer.type === 'symbol' && layer.layout?.['text-field']) map.setLayoutProperty(layer.id, 'text-field', ['coalesce', ['get', 'name:ko'], ['get', 'name']]);
  }
  if (view === 'arrival' && map.getSource('openmaptiles')) {
    map.addLayer({ id: 'ruple-buildings', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 13, paint: {
      'fill-extrusion-color': tokens.getPropertyValue('--pleos-basic-100'), 'fill-extrusion-opacity': .92,
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8], 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
    } });
  }
  map.addSource('ruple-route', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: route.map(([x, y]) => [x, y]) } } });
  const layout = { 'line-cap': 'round', 'line-join': 'round' } as const;
  map.addLayer({ id: 'ruple-route-glow', type: 'line', source: 'ruple-route', layout, paint: { 'line-color': color, 'line-width': 14, 'line-opacity': .28, 'line-blur': 3 } });
  map.addLayer({ id: 'ruple-route-line', type: 'line', source: 'ruple-route', layout, paint: { 'line-color': color, 'line-width': 5 } });
  map.addSource('ruple-ends', { type: 'geojson', data: { type: 'FeatureCollection', features: [route[0], route[route.length - 1]].map(([x, y]) => (
    { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [x, y] } })) } });
  map.addLayer({ id: 'ruple-route-ends', type: 'circle', source: 'ruple-ends', paint: { 'circle-radius': 8, 'circle-color': '#ffffff', 'circle-stroke-color': color, 'circle-stroke-width': 4 } });
}

function RouteSketch({ route }: { route: readonly RouteCoordinate[] }) {
  if (!route.length) return null;
  const scale = Math.cos((route[0][1] * Math.PI) / 180);
  const [xs, ys] = [route.map(([x]) => x * scale), route.map(([, y]) => y)];
  const [minX, minY] = [Math.min(...xs), Math.min(...ys)];
  const [width, height] = [Math.max(...xs) - minX, Math.max(...ys) - minY];
  const unit = 80 / (Math.max(width, height) || 1);
  const points = xs.map((x, index) => [50 + (x - minX - width / 2) * unit, 50 - (ys[index] - minY - height / 2) * unit]);
  return <svg aria-hidden="true" viewBox="0 0 100 100" className="absolute inset-x-0 top-[var(--map-inset-top,0px)] h-[calc(100%-var(--map-inset-top,0px)-var(--map-inset-bottom,0px))] w-full">
    <polyline points={points.map((point) => point.join(',')).join(' ')} fill="none" stroke="var(--ring)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    {[points[0], points[points.length - 1]].map(([cx, cy], index) => <circle key={index} cx={cx} cy={cy} r="2.5" fill="var(--card)" stroke="var(--ring)" strokeWidth="3" vectorEffect="non-scaling-stroke" />)}
  </svg>;
}

// A static view of one route. The sketch stays underneath, so a host without WebGL or tiles still shows the route.
// The layout names the edges it covers with --map-inset-top and --map-inset-bottom, so the whole route stays visible.
export function RouteMap({ route, label, view = 'overview', className }: {
  route: readonly RouteCoordinate[]; label: string; view?: RouteMapView; className?: string;
}) {
  const theme = useResolvedTheme();
  const figure = useRef<HTMLElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<MapState>('loading');
  useEffect(() => {
    let closed = false;
    let failed = false;
    let map: MapLibreMap | undefined;
    let [tilesLoaded, tilesFailed] = [0, 0];
    const fail = () => {
      failed = true;
      if (!closed) setState('fallback');
    };
    setState('loading');
    if (!supportsWebGL()) { fail(); return; }
    void loadMapLibre().then(({ Map, setWorkerUrl }) => {
      if (closed || !container.current) return;
      setWorkerUrl(workerUrl);
      const layout = getComputedStyle(figure.current ?? container.current);
      const inset = (name: string) => Number.parseFloat(layout.getPropertyValue(name)) || 0;
      map = new Map({ container: container.current, style: styleUrl(theme), interactive: false, attributionControl: false,
        ...cameraFor(route, view, inset('--map-inset-top'), inset('--map-inset-bottom')) });
      map.on('data', (event) => { if ('tile' in event && event.tile) tilesLoaded += 1; });
      map.on('load', () => {
        if (tilesFailed && !tilesLoaded) fail();
        if (closed || failed || !map || !container.current) return;
        addRoute(map, route, view, getComputedStyle(container.current));
        setState('ready');
      });
      // A few missing tiles leave a usable map; a missing style, source or every tile does not.
      map.on('error', (event) => {
        if ('tile' in event) tilesFailed += 1;
        else if (!map?.loaded()) fail();
      });
      map.on('webglcontextlost', fail);
    }).catch(fail);
    return () => { closed = true; map?.remove(); };
  }, [route, theme, view]);
  return <figure ref={figure} aria-label={label} data-map-state={state} className={cn('relative m-0 overflow-hidden bg-muted', className)}>
    <RouteSketch route={route} />
    <div aria-hidden="true" className={cn('absolute inset-0 transition-opacity motion-reduce:transition-none', state === 'ready' ? 'opacity-100' : 'opacity-0')}>
      <div ref={container} className="size-full" />
    </div>
    {state === 'ready' && <figcaption className="absolute top-2 right-2 rounded-sm bg-card/85 px-2 py-0.5 text-xs text-foreground">
      <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> · <a href="https://www.openmaptiles.org" target="_blank" rel="noreferrer">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
    </figcaption>}
  </figure>;
}
