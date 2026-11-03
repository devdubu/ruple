import { HomeHero, PageHeading, RoutineIcon, type FeatureEntry } from '@ruple/presentation';
import { sampleTrip } from './sample-trip';

function AutomationPage() {
  return <PageHeading title="루틴 관리" description="내가 승인한 루틴과 이동 계획을 한곳에서 관리하세요." />;
}

function NextTripHero() {
  return <HomeHero title="다음 이동" status="시험 자료" time={sampleTrip.time} detail={sampleTrip.detail} days={sampleTrip.days}
    route={sampleTrip.route} routeLabel="시험 자료 경로 지도" href="#/routines" actionLabel="루틴 관리 열기" />;
}

export const automationFeature: FeatureEntry = {
  id: 'automation',
  path: '/routines',
  label: '루틴',
  icon: RoutineIcon,
  Component: AutomationPage,
  homeCards: [{ id: 'next-trip', order: 10, hero: true, Component: NextTripHero }],
};
