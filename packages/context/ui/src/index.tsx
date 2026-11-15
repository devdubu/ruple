import { apiErrorDetails } from '@ruple/platform-client';
import { AsyncContent, BackIcon, Button, HomeCard, PageHeading, ProposalIcon, useDeviceProfile, type FeatureEntry } from '@ruple/presentation';
import { useEffect, useRef, useState } from 'react';
import { CommuteBriefing } from './briefing/commute-briefing';
import { LearnedPlaces } from './places/learned-places';
import { PlaceChecks } from './places/place-check';
import { useApprovalOutcome, useProposals, type ResponseBody, type ResponseResult } from './proposals/api';
import { ProposalCard, proposalTitle } from './proposals/proposal-card';

/** Says what happened: recording an approval is not the same as the routine being registered. */
function noticeFor(result: ResponseResult) {
  if (result.response === 'postponed') return '당분간 이 추천을 숨겨 둘게요.';
  if (result.response === 'rejected') return '이 추천을 닫았어요.';
  return approvalNotice(result.approval?.state ?? 'pending');
}

/** How the routine registration ended. Track B registers it a few seconds after the approval is recorded. */
function approvalNotice(state: string) {
  if (state === 'succeeded') return '루틴에 추가했어요. 루틴 메뉴에서 볼 수 있어요.';
  if (state === 'failed' || state === 'conflict') return '승인은 기록했지만 루틴을 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.';
  return '승인을 기록했어요. 루틴 반영은 진행 중이에요.';
}

/** Managing learned places is not a daily task, so it lives behind one button instead of under every visit. */
function PlacesView({ onBack }: { onBack: () => void }) {
  return <div className="grid gap-6 break-keep">
    <Button variant="ghost" className="justify-self-start" onClick={onBack}><BackIcon aria-hidden="true" className="size-5" />추천으로 돌아가기</Button>
    <PageHeading title="내가 다니는 곳" description="추천에 쓰지 않을 곳은 빼거나 지울 수 있어요." />
    <LearnedPlaces />
  </div>;
}

function ContextPage() {
  const proposals = useProposals();
  const [notice, setNotice] = useState<string>();
  const [managing, setManaging] = useState(false);
  const approvalOutcome = useApprovalOutcome();
  const watching = useRef<AbortController | null>(null);
  useEffect(() => () => watching.current?.abort(), []);
  // An approval is only recorded at first; the notice follows it until the routine exists, or says that it could not be made.
  const answered = (result: ResponseResult, request: { proposalId: string; body: ResponseBody }) => {
    setNotice(noticeFor(result));
    watching.current?.abort();
    if (result.approval?.state !== 'pending') return;
    const watch = new AbortController();
    watching.current = watch;
    approvalOutcome(request.proposalId, request.body, watch.signal)
      .then((state) => { if (!watch.signal.aborted) setNotice(approvalNotice(state)); })
      // Leaving the page or a lost connection: the first notice already said the routine is on its way.
      .catch(() => undefined);
  };
  // One decision at a time while driving.
  const car = useDeviceProfile() === 'car';
  const shown = car ? 1 : Number.POSITIVE_INFINITY;
  const failure = proposals.error ? apiErrorDetails(proposals.error) : undefined;
  if (managing) return <PlacesView onBack={() => setManaging(false)} />;
  const count = proposals.data?.length ?? 0;
  // Korean wraps between words, not inside one: "엔진오일 교체", never "엔진오일 교 / 체".
  // The car's screen is short: the description and wide gaps would push the decision off it (the home does the same).
  return <div className={car ? 'grid gap-4 break-keep' : 'grid gap-8 break-keep'}>
    <PageHeading title="추천 루틴" description={car ? undefined : '내 이동 기록에서 찾았어요.'} />
    <p role="status" className={notice ? 'rounded-lg bg-primary/10 px-4 py-3 text-base font-medium' : 'sr-only'}>{notice}</p>
    <section className="grid gap-4" aria-labelledby="decide-title">
      <h2 id="decide-title" className="text-lg font-semibold">{count ? `골라 주세요 · ${count}건` : '골라 주세요'}</h2>
      <AsyncContent data={proposals.data} isPending={proposals.isPending} isError={proposals.isError} fetchStatus={proposals.fetchStatus}
        isEmpty={(items) => items.length === 0} errorMessage={failure?.message} requestId={failure?.requestId}
        onRetry={() => void proposals.refetch()} emptyTitle="지금은 추천할 루틴이 없어요"
        emptyDescription="이동 기록이 쌓이면 나에게 맞는 루틴을 추천해 드릴게요.">
        {(items) => <div className="grid gap-4">
          {items.slice(0, shown).map((proposal) => <ProposalCard key={`${proposal.proposalId}:${proposal.version}`} proposal={proposal}
            onAnswered={answered} />)}
        </div>}
      </AsyncContent>
    </section>
    <PlaceChecks />
    <CommuteBriefing />
    <div className="flex flex-wrap gap-x-6 gap-y-2">
      {/* Registering a routine belongs to track B; the places it offers come from GET /context/place-options. */}
      <a href="#/routines" className="text-base font-medium underline underline-offset-4">추천을 기다리지 않고 루틴 직접 만들기</a>
      <button type="button" className="text-base font-medium underline underline-offset-4" onClick={() => setManaging(true)}>내가 다니는 곳 관리</button>
    </div>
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
