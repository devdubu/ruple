import { HomeCard, PageHeading, ProposalIcon, type FeatureEntry } from '@ruple/presentation';

function ContextPage() {
  return <PageHeading title="근거와 제안" description="이동 기록과 등록 장소를 바탕으로 나에게 맞는 루틴을 살펴보세요." />;
}

function PendingProposalCard() {
  return <HomeCard title="대기 중인 제안" status="연결 전" description="승인을 기다리는 루틴 제안이 여기에 표시됩니다."
    href="#/context" actionLabel="근거와 제안 열기" />;
}

export const contextFeature: FeatureEntry = {
  id: 'context',
  path: '/context',
  label: '제안',
  icon: ProposalIcon,
  Component: ContextPage,
  homeCards: [{ id: 'pending-proposal', order: 20, Component: PendingProposalCard }],
};
