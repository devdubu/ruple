import { apiErrorDetails } from '@ruple/platform-client';
import { AsyncContent, HomeCard, PageHeading, ProposalIcon, useDeviceProfile, type FeatureEntry } from '@ruple/presentation';
import { useState } from 'react';
import { CommuteBriefing } from './briefing/commute-briefing';
import { LearnedPlaces } from './places/learned-places';
import { PlaceChecks } from './places/place-check';
import { useProposals, type ResponseResult } from './proposals/api';
import { ProposalCard, proposalTitle } from './proposals/proposal-card';

/** Says what happened: recording an approval is not the same as the routine being registered. */
function noticeFor(result: ResponseResult) {
  if (result.response === 'postponed') return '30일 동안 이 추천을 숨겨 둘게요.';
  if (result.response === 'rejected') return '이 추천을 닫았어요.';
  return '승인을 기록했어요. 루틴 반영은 진행 중이에요.';
}

function ContextPage() {
  const proposals = useProposals();
  const [notice, setNotice] = useState<string>();
  // One decision at a time while driving.
  const shown = useDeviceProfile() === 'car' ? 1 : Number.POSITIVE_INFINITY;
  const failure = proposals.error ? apiErrorDetails(proposals.error) : undefined;
  return <div className="grid gap-8">
    <PageHeading title="추천 루틴" description="이동 기록과 등록 장소를 바탕으로 나에게 맞는 루틴을 살펴보세요." />
    <p role="status" className={notice ? 'text-sm font-medium' : 'sr-only'}>{notice}</p>
    <CommuteBriefing />
    <PlaceChecks />
    <AsyncContent data={proposals.data} isPending={proposals.isPending} isError={proposals.isError} fetchStatus={proposals.fetchStatus}
      isEmpty={(items) => items.length === 0} errorMessage={failure?.message} requestId={failure?.requestId}
      onRetry={() => void proposals.refetch()} emptyTitle="지금은 추천할 루틴이 없어요"
      emptyDescription="이동 기록이 쌓이면 나에게 맞는 루틴을 추천해 드릴게요.">
      {(items) => <div className="grid gap-4">
        {items.slice(0, shown).map((proposal) => <ProposalCard key={`${proposal.proposalId}:${proposal.version}`} proposal={proposal}
          onAnswered={(result) => setNotice(noticeFor(result))} />)}
      </div>}
    </AsyncContent>
    {/* Registering a routine belongs to track B; the places it offers come from GET /context/place-options. */}
    <a href="#/routines" className="justify-self-start text-sm font-medium underline underline-offset-4">추천을 기다리지 않고 루틴 직접 만들기</a>
    <LearnedPlaces />
  </div>;
}

function PendingProposalCard() {
  const proposals = useProposals();
  const items = proposals.data;
  const status = items ? (items.length ? `${items.length}건` : '없음') : proposals.isError ? '확인 실패' : '확인 중';
  const description = items?.length ? proposalTitle(items[0])
    : proposals.isError && !items ? '추천 루틴을 확인하지 못했어요.' : '내 기록에서 찾은 추천 루틴이 여기에 표시돼요.';
  return <HomeCard title="새 추천 루틴" status={status} description={description} href="#/context" actionLabel="추천 루틴 보기" />;
}

export const contextFeature: FeatureEntry = {
  id: 'context',
  path: '/context',
  label: '추천',
  icon: ProposalIcon,
  Component: ContextPage,
  homeCards: [{ id: 'pending-proposal', order: 20, Component: PendingProposalCard }],
};
