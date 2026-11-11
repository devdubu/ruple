import { ActivityIcon, HomeCard, PageHeading, type FeatureEntry } from '@ruple/presentation';

function InteractionPage() {
  return <PageHeading title="실행과 알림" description="이동에 필요한 안내와 진행 상황을 확인하세요." />;
}

function RecentRunCard() {
  return <HomeCard title="최근 실행 상태" status="연결 전" description="최근 실행의 진행과 결과가 여기에 표시됩니다."
    href="#/activity" actionLabel="실행과 알림 열기" />;
}

export const interactionFeature: FeatureEntry = {
  id: 'interaction',
  path: '/activity',
  label: '실행',
  icon: ActivityIcon,
  Component: InteractionPage,
  homeCards: [{ id: 'recent-run', order: 30, Component: RecentRunCard }],
};
