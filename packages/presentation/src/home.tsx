import { ScreenBoundary } from './app-shell';
import { PageHeading } from './components/page-heading';
import { EmptyState } from './components/states';
import { Badge } from './components/ui/badge';
import { buttonVariants } from './components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './components/ui/card';
import { useDeviceProfile } from './device';
import { HomeIcon } from './icons';
import { defineFeatures, type FeatureEntry, type HomeCardEntry } from './registry';
import { createSettingsFeature } from './settings';

export function HomeCard({ title, status, description, href, actionLabel }: {
  title: string; status: string; description: string; href: string; actionLabel: string;
}) {
  return <Card className="flex flex-col justify-between">
    <CardHeader>
      <div className="flex flex-wrap items-center justify-between gap-2"><CardTitle>{title}</CardTitle><Badge>{status}</Badge></div>
      <CardDescription>{description}</CardDescription>
    </CardHeader>
    <CardContent><a href={href} className={buttonVariants({ variant: 'secondary', size: 'sm' })}>{actionLabel}</a></CardContent>
  </Card>;
}

function HomePage({ cards }: { cards: HomeCardEntry[] }) {
  const device = useDeviceProfile();
  return <div className="grid gap-6">
    <PageHeading title="오늘의 이동" description={device === 'car' ? undefined : '다음 이동과 확인할 일을 한곳에서 살펴보세요.'} />
    {cards.length
      ? <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-4 @2xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)] @2xl:[&>:first-child]:row-span-2">
        {cards.map(({ id, Component }) => <ScreenBoundary key={id} title="이 카드를 표시하지 못했어요"><Component /></ScreenBoundary>)}
      </div>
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
