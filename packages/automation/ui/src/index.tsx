import { HomeCard, PageHeading, RoutineIcon, type FeatureEntry } from '@ruple/presentation';

function AutomationPage() {
  return <PageHeading title="루틴 관리" description="내가 승인한 루틴과 이동 계획을 한곳에서 관리하세요." />;
}

function NextTripCard() {
  return <HomeCard title="다음 이동" status="연결 전" description="승인한 루틴의 다음 이동이 여기에 표시됩니다."
    href="#/routines" actionLabel="루틴 관리 열기" />;
}

export const automationFeature: FeatureEntry = {
  id: 'automation',
  path: '/routines',
  label: '루틴',
  icon: RoutineIcon,
  Component: AutomationPage,
  homeCards: [{ id: 'next-trip', order: 10, Component: NextTripCard }],
};
