// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- every package that reaches this source must see the asset types
/// <reference path="./assets.d.ts" />
import { ScreenBoundary } from './app-shell';
import vehicleImage from './assets/vehicle.webp';
import { PageHeading } from './components/page-heading';
import { EmptyState } from './components/states';
import { Badge } from './components/ui/badge';
import { buttonVariants } from './components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './components/ui/card';
import { useDeviceProfile } from './device';
import { HomeIcon } from './icons';
import { defineFeatures, type FeatureEntry, type HomeCardEntry } from './registry';
import { RouteMap, type RouteCoordinate } from './route-map';
import { createSettingsFeature } from './settings';
import { Art, WeekdayDots } from './visuals';

/**
 * art = a picture (from `art`/`placeArt`) shown before the title on the phone, so the card reads before its words.
 * The car keeps its home cards as one-line links: the hero's vehicle is the only picture there and the home must fit without scrolling.
 */
export function HomeCard({ title, status, description, href, actionLabel, art }: {
  title: string; status: string; description: string; href: string; actionLabel: string; art?: string;
}) {
  const device = useDeviceProfile();
  if (device === 'car') {
    return <a href={href} className="flex min-h-[var(--control-height)] min-w-0 items-center justify-between gap-3 rounded-lg border bg-card px-5 text-card-foreground transition-colors hover:bg-secondary motion-reduce:transition-none">
      <CardTitle className="truncate">{title}</CardTitle><Badge className="shrink-0">{status}</Badge>
    </a>;
  }
  return <Card className="flex flex-col justify-between">
    <CardHeader>
      <div className="flex items-center gap-3">
        {art && <Art src={art} size="sm" />}
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2"><CardTitle>{title}</CardTitle><Badge>{status}</Badge></div>
      </div>
      <CardDescription>{description}</CardDescription>
    </CardHeader>
    <CardContent><a href={href} className={buttonVariants({ variant: 'secondary', size: 'sm' })}>{actionLabel}</a></CardContent>
  </Card>;
}

// Places the map and the panel directly in the home grid, so the feature fills in data and the home owns the layout.
export function HomeHero({ title, status, time, detail, days, route, routeLabel, href, actionLabel }: {
  title: string; status: string; time: string; detail: string; days: readonly boolean[];
  route: readonly RouteCoordinate[]; routeLabel: string; href: string; actionLabel: string;
}) {
  const device = useDeviceProfile();
  const chosenDays = days.flatMap((on, index) => (on ? [index + 1] : []));
  return <>
    {/* In the narrow layout the title covers the top of the map and the panel overlaps its bottom. */}
    <RouteMap route={route} label={routeLabel} view={device === 'car' ? 'overview' : 'arrival'}
      className="-mx-[var(--page-space)] -mt-6 h-[46dvh] min-h-72 [--map-inset-bottom:88px] [--map-inset-top:84px] [grid-area:map] @2xl:m-0 @2xl:h-auto @2xl:rounded-lg @2xl:border @2xl:[--map-inset-bottom:0px] @2xl:[--map-inset-top:0px]" />
    <Card className="relative z-10 -mt-20 flex min-h-0 flex-col [grid-area:panel] @2xl:mt-0">
      <CardHeader className="pb-0">
        <div className="flex flex-wrap items-center justify-between gap-2"><CardTitle>{title}</CardTitle><Badge>{status}</Badge></div>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col pt-3">
        {/* Day chips carry their names, so the pattern reads without a legend. The car puts small chips beside the time:
            its landscape home has no height to spare for another row. */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p className="text-[length:calc(var(--font-size-base)*2.5)] leading-tight font-bold tabular-nums">{time}</p>
            {device === 'car' && <WeekdayDots days={chosenDays} size="sm" />}
          </div>
          <p className="text-base">{detail}</p>
        </div>
        {device !== 'car' && <div className="mt-3"><WeekdayDots days={chosenDays} /></div>}
        {device === 'car' && <div className="relative flex min-h-0 flex-1 items-center justify-center">
          <span aria-hidden="true" className="absolute bottom-[12%] h-[12%] w-4/5 rounded-[50%] bg-foreground/15 blur-xl" />
          <img src={vehicleImage} alt="" className="relative max-h-full w-full object-contain" />
        </div>}
        <a href={href} className={buttonVariants({ size: device === 'car' ? 'sm' : 'default' })}>{actionLabel}</a>
      </CardContent>
    </Card>
  </>;
}

function CardList({ cards }: { cards: HomeCardEntry[] }) {
  return <>{cards.map(({ id, Component }) => <ScreenBoundary key={id} title="이 카드를 표시하지 못했어요"><Component /></ScreenBoundary>)}</>;
}

function HomePage({ cards }: { cards: HomeCardEntry[] }) {
  const hero = cards.find((card) => card.hero);
  if (hero) {
    return <div className="grid grid-cols-[minmax(0,1fr)] gap-4 [grid-template-areas:'map'_'panel'_'cards'] @2xl:min-h-[calc(100dvh-3rem)] @2xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)] @2xl:grid-rows-[auto_minmax(0,1fr)_auto] @2xl:[grid-template-areas:'title_map'_'panel_map'_'panel_cards']">
      <h1 className="z-10 mt-3 self-start justify-self-start rounded-md bg-card/90 px-4 py-2 text-lg font-semibold [grid-area:map] @2xl:m-0 @2xl:rounded-none @2xl:bg-transparent @2xl:p-0 @2xl:text-3xl @2xl:leading-tight @2xl:tracking-tight @2xl:[grid-area:title]">오늘의 이동</h1>
      <ScreenBoundary key={hero.id} title="이 카드를 표시하지 못했어요"><hero.Component /></ScreenBoundary>
      <div className="grid gap-4 [grid-area:cards]"><CardList cards={cards.filter((card) => card !== hero)} /></div>
    </div>;
  }
  return <div className="grid gap-6">
    <PageHeading title="오늘의 이동" />
    {cards.length
      ? <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-4"><CardList cards={cards} /></div>
      : <EmptyState title="표시할 카드가 없어요" />}
  </div>;
}

// The home owns layout only; each card and its data stay in the feature package that registered it.
export function createHomeFeature(features: FeatureEntry[]): FeatureEntry {
  const cards = features.flatMap((feature) => feature.homeCards ?? []).sort((a, b) => a.order - b.order);
  return { id: 'home', path: '/home', label: '홈', icon: HomeIcon, Component: () => <HomePage cards={cards} /> };
}

export function defineAppFeatures(features: FeatureEntry[]): FeatureEntry[] {
  return defineFeatures([createHomeFeature(features), ...features, createSettingsFeature(features)]);
}
