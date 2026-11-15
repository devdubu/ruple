import { ApiError, apiErrorDetails } from '@ruple/platform-client';
import { Art, art, Badge, Button, Card, CardContent, CardTitle, CycleRing, InputField, placeArt, useDeviceProfile, vehicleImage, WeekdayDots } from '@ruple/presentation';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { newCommandId, useRespondToProposal, type Modification, type Proposal, type ResponseBody, type ResponseKind, type ResponseResult } from './api';

const weekdayNames = ['월', '화', '수', '목', '금', '토', '일'];

const intervalText = (days: number) => (days < 60 ? `${Math.round(days / 7)}주` : `${Math.round(days / 30)}달`);
const seoulDate = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', ...options }).format(new Date(iso));

export function proposalTitle(proposal: Proposal) {
  const place = proposal.place.name ?? '이 장소';
  if (proposal.routineKind === 'commute') return `${place} 출근`;
  if (proposal.routineKind === 'accumulation') return `${place} 챙기기`;
  return '엔진오일 교체 챙기기';
}

/** The one line under the picture: what the records showed, in plain words. */
function reasonLine(proposal: Proposal) {
  if (proposal.routineKind === 'maintenance') return '지난 교체를 기준으로 계산했어요';
  if (proposal.adjustment) {
    const { reason, observed } = proposal.adjustment;
    if (reason === 'drift') return `요즘은 이 시간에 나가셨어요 (${observed}번)`;
    return reason === 'repeated_skips' ? `최근 ${observed}번 건너뛰셨어요` : `최근 ${observed}번 미루셨어요`;
  }
  if (proposal.routineKind === 'commute') {
    if (proposal.mode === 'confirm' && proposal.condition.leaving) return '나가시는 시각이 날마다 달랐어요';
    if (proposal.mode === 'confirm') return '몇 시에 나가시는지 알려 주세요';
    return `${proposal.basis.observedDays}일 중 ${proposal.basis.matchedDays}일 이 시간에 나가셨어요`;
  }
  if (proposal.mode === 'ask') return '얼마마다 가시는지 골라 주세요';
  return `${proposal.basis.visitCount}번 다녀오셨어요`;
}

function basisBadge(proposal: Proposal) {
  if (proposal.mode === 'adjust') return '조정 추천';
  if (proposal.routineKind === 'commute') {
    if (proposal.condition.leaving) return '내 출발 기록';
    return proposal.basis.confidence === 'frequent' ? '자주 있는 일' : proposal.basis.confidence === 'sometimes' ? '가끔 있는 일' : '확인 필요';
  }
  if (proposal.routineKind === 'accumulation') return proposal.mode === 'ask' ? '확인 필요' : `내 기록 ${proposal.basis.visitCount}회`;
  return '공식 기준';
}

/** Separates what the records suggest from what is still unknown, and from what the user said. */
function certaintyNote(proposal: Proposal) {
  if (proposal.routineKind !== 'maintenance' && proposal.adjustment) {
    const { reason, observed } = proposal.adjustment;
    if (reason === 'drift') return `추정: 승인 뒤 실제 기록 ${observed}건에서 읽었어요. 바꾸기 전까지 지금 루틴은 그대로예요.`;
    return `확인: 최근 ${observed}번의 반응이에요. 바꾸기 전까지 지금 루틴은 그대로예요.`;
  }
  if (proposal.routineKind === 'commute') {
    if (proposal.mode === 'confirm' && proposal.condition.leaving) {
      return '추정: 집에서 나선 기록에서 읽었어요. 미확인: 출발 시각이 일정하지 않아 시각은 정하지 않았어요.';
    }
    if (proposal.mode === 'confirm') return '미확인: 기록만으로는 출발 시각을 정하지 못했어요.';
    return `추정: 이동한 ${proposal.basis.observedDays}일 중 ${proposal.basis.matchedDays}일의 출발 시각에서 읽었어요.`;
  }
  if (proposal.routineKind === 'accumulation') {
    if (proposal.mode === 'ask') return '미확인: 방문 기록이 적어 간격을 정하지 못했어요.';
    return `추정: 방문 ${proposal.basis.visitCount}회의 간격에서 읽었어요.`;
  }
  const distance = proposal.condition.baselineOdometerKm === null ? ' 정비 당시 주행거리를 받지 못해 기간으로만 계산했어요.' : '';
  return `확인: 교체 사실은 직접 답한 내용이에요. 추정: 다음 시기는 공식 주기로 계산했어요.${distance}`;
}

/** The first answer needs input when the proposal has no value to approve yet. Leaving home is a value. */
const needsInput = (proposal: Proposal) => (proposal.routineKind === 'commute'
  ? (proposal.condition.departureLocalTime === null && !proposal.condition.leaving) || (proposal.adjustment !== undefined && proposal.adjustment.reason !== 'drift')
  : proposal.routineKind === 'accumulation' && proposal.condition.intervalDays === null);

/** The big picture of the card: a time, a cycle, or the car. */
function Hero({ proposal }: { proposal: Proposal }) {
  if (proposal.routineKind === 'commute') {
    const { departureLocalTime, weekdays, leaving } = proposal.condition;
    const before = proposal.adjustment?.reason === 'drift' ? proposal.adjustment.from.departure : null;
    if (departureLocalTime === null && leaving) {
      return <div className="grid gap-3">
        <div className="grid gap-1">
          <p className="text-3xl leading-tight font-bold">집에서 나설 때</p>
          <p className="text-base text-muted-foreground tabular-nums">{leaving.between.join('~')} 사이</p>
        </div>
        <WeekdayDots days={weekdays} />
      </div>;
    }
    return <div className="grid gap-3">
      <p className="flex items-baseline gap-3 tabular-nums">
        {before && <span className="text-2xl text-muted-foreground line-through">{before}</span>}
        <span className="text-5xl leading-none font-bold">{departureLocalTime ?? '--:--'}</span>
      </p>
      <WeekdayDots days={weekdays} />
    </div>;
  }
  if (proposal.routineKind === 'accumulation') {
    const { intervalDays, nextDueAt } = proposal.condition;
    if (intervalDays === null) return null;
    const before = proposal.adjustment ? proposal.adjustment.from.intervalDays : null;
    return <div className="flex items-center gap-4">
      <CycleRing label={intervalText(intervalDays)} />
      <div className="grid gap-1">
        <p className="text-lg font-semibold">{intervalText(intervalDays)}마다</p>
        {before && <p className="text-sm text-muted-foreground line-through">{intervalText(before)}마다</p>}
        {/* A due date already behind us reads as a mistake, so say it is time instead (track B then reminds the next day). */}
        {nextDueAt && (new Date(nextDueAt).getTime() < Date.now()
          ? <p className="text-base font-semibold text-[var(--pleos-informative-positive)]">지금 갈 때예요</p>
          : <p className="text-base">다음 {seoulDate(nextDueAt, { month: 'long', day: 'numeric' })}</p>)}
      </div>
    </div>;
  }
  return <div className="flex items-center gap-4">
    <img src={vehicleImage} alt="" aria-hidden="true" className="h-20 w-32 shrink-0 object-contain" />
    <div className="grid gap-1">
      <p className="text-sm text-muted-foreground">다음 교체</p>
      <p className="text-2xl font-bold">{seoulDate(proposal.condition.nextDueAt, { year: 'numeric', month: 'long' })}쯤</p>
    </div>
  </div>;
}

function CommuteEditor({ proposal, pending, onSubmit }: {
  proposal: Extract<Proposal, { routineKind: 'commute' }>; pending: boolean; onSubmit: (change: Modification) => void;
}) {
  const [time, setTime] = useState(proposal.condition.departureLocalTime ?? '');
  const [days, setDays] = useState(proposal.condition.weekdays);
  const [error, setError] = useState<string>();
  const toggle = (day: number) => setDays((now) => (now.includes(day) ? now.filter((d) => d !== day) : [...now, day]));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    // On a leaving-home card the time is optional: without one only the weekdays change.
    if (!time && !proposal.condition.leaving) { setError('출발 시각을 입력해 주세요.'); return; }
    if (!days.length) { setError('요일을 하나 이상 골라 주세요.'); return; }
    const change: Modification = {};
    if (time && time !== proposal.condition.departureLocalTime) change.departureLocalTime = time;
    if ([...days].sort().join() !== [...proposal.condition.weekdays].sort().join()) change.weekdays = [...days].sort();
    if (!Object.keys(change).length) { setError('바뀐 내용이 없어요.'); return; }
    setError(undefined);
    onSubmit(change);
  };
  return <form onSubmit={submit} noValidate className="grid gap-4 rounded-lg bg-muted/50 p-4">
    <InputField label="출발 시각" type="time" value={time} onChange={(event) => setTime(event.target.value)} error={error} />
    <fieldset className="grid gap-2">
      <legend className="text-sm font-medium">요일</legend>
      <div className="flex flex-wrap gap-2">
        {weekdayNames.map((name, index) => <Button key={name} size="sm" variant={days.includes(index + 1) ? 'primary' : 'secondary'}
          aria-pressed={days.includes(index + 1)} onClick={() => toggle(index + 1)}>{name}</Button>)}
      </div>
    </fieldset>
    <Button type="submit" size="lg" pending={pending}>이대로 챙겨 주세요</Button>
  </form>;
}

/** Asking for an interval is one tap on a big choice; typing a number is tucked away. */
function IntervalEditor({ proposal, pending, onSubmit }: {
  proposal: Extract<Proposal, { routineKind: 'accumulation' }>; pending: boolean; onSubmit: (change: Modification) => void;
}) {
  const [days, setDays] = useState(proposal.condition.intervalDays === null ? '' : String(proposal.condition.intervalDays));
  const [error, setError] = useState<string>();
  const choose = (value: number) => {
    if (value === proposal.condition.intervalDays) { setError('바뀐 내용이 없어요.'); return; }
    setError(undefined);
    onSubmit({ intervalDays: value });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = Number(days);
    if (!Number.isInteger(value) || value < 14 || value > 365) { setError('14일에서 365일 사이로 입력해 주세요.'); return; }
    choose(value);
  };
  const choices = proposal.condition.choicesDays ?? [14, 30, 60];
  return <div className="grid gap-3 rounded-lg bg-muted/50 p-4">
    <div className="grid grid-cols-3 gap-2">
      {choices.map((choice) => <Button key={choice} size="lg" variant="secondary" disabled={pending}
        onClick={() => choose(choice)}>{intervalText(choice)}</Button>)}
    </div>
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">직접 입력</summary>
      <form onSubmit={submit} noValidate className="mt-3 grid gap-3">
        <InputField label="방문 간격(일)" type="number" inputMode="numeric" min={14} max={365} value={days}
          onChange={(event) => setDays(event.target.value)} />
        <Button type="submit" pending={pending}>이대로 챙겨 주세요</Button>
      </form>
    </details>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}

function Quiet({ children, ...props }: { children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return <button type="button" {...props}
    className="min-h-11 px-3 text-base text-muted-foreground underline-offset-4 hover:underline disabled:opacity-50">{children}</button>;
}

/** The picture for a proposal; the home card uses the same one so both screens show the same place. */
export function proposalArt(proposal: Proposal) {
  return proposal.routineKind === 'maintenance' ? art.maintenance
    : placeArt(proposal.place.category, proposal.place.name, proposal.routineKind === 'commute' ? art.office : art.calendar);
}

export function ProposalCard({ proposal, onAnswered }: {
  proposal: Proposal; onAnswered: (result: ResponseResult, request: { proposalId: string; body: ResponseBody }) => void;
}) {
  const respond = useRespondToProposal();
  const car = useDeviceProfile() === 'car';
  const mustEdit = needsInput(proposal);
  const editable = proposal.routineKind !== 'maintenance';
  const [editing, setEditing] = useState(mustEdit);
  // A resend after no answer uses the same key, so the server records the answer once.
  const sent = useRef<{ answer: string; commandId: string } | null>(null);

  function send(response: ResponseKind, modification?: Modification) {
    const answer = JSON.stringify({ response, modification });
    if (sent.current?.answer !== answer) sent.current = { answer, commandId: newCommandId() };
    const request = { proposalId: proposal.proposalId, body: {
      commandId: sent.current.commandId, version: proposal.version, response, ...(modification ? { modification } : {}),
    } };
    respond.mutate(request, {
      onSuccess: (result) => { sent.current = null; onAnswered(result, request); },
      onError: (error) => { if (error instanceof ApiError && error.kind === 'http') sent.current = null; },
    });
  }
  const failure = respond.error ? apiErrorDetails(respond.error) : null;
  const picture = proposalArt(proposal);
  const editLabel = proposal.routineKind === 'commute'
    ? (proposal.condition.leaving ? '시간으로 정하기' : '시간 바꾸기') : '주기 바꾸기';

  // A wide window (the car's landscape screen) puts the decision beside the content, so the button never falls below the fold.
  return <Card>
    <CardContent className="grid gap-5 pt-6 @xl:grid-cols-2 @xl:gap-x-8">
      <div className="grid content-start gap-5">
        {/* Picture and title share one top line; the test-data mark sits above so the title keeps the full width. */}
        <div className="flex items-start gap-3">
          <Art src={picture} size="sm" />
          <div className="grid min-w-0 flex-1 gap-1">
            {proposal.includesSynthetic && <Badge tone="warning" className="px-2 py-0.5 text-xs">시험 자료</Badge>}
            <CardTitle className="text-xl leading-snug">{proposalTitle(proposal)}</CardTitle>
            <p className="text-base text-muted-foreground">{reasonLine(proposal)}</p>
          </div>
        </div>
        <Hero proposal={proposal} />
      </div>
      <div className="grid content-start gap-3 @xl:content-center">
        {editing && proposal.routineKind === 'commute'
          && <CommuteEditor proposal={proposal} pending={respond.isPending} onSubmit={(change) => send('approved_modified', change)} />}
        {editing && proposal.routineKind === 'accumulation'
          && <IntervalEditor proposal={proposal} pending={respond.isPending} onSubmit={(change) => send('approved_modified', change)} />}
        {failure && <div role="alert" className="grid gap-1 text-sm text-destructive">
          <p>{failure.message}</p>
          {failure.requestId && <p className="break-all text-muted-foreground">문의 번호: {failure.requestId}</p>}
        </div>}
        {/* The car's large button is 100px tall; the default one keeps the choices under it on a short screen. */}
        {!editing && <Button size={car ? 'default' : 'lg'} className="w-full" pending={respond.isPending} onClick={() => send('approved')}>챙겨 주세요</Button>}
        <div className="flex flex-wrap items-center justify-center gap-x-2">
          {editable && !mustEdit && <Quiet disabled={respond.isPending} onClick={() => setEditing((open) => !open)}>{editing ? '바꾸지 않기' : editLabel}</Quiet>}
          <Quiet disabled={respond.isPending} onClick={() => send('postponed')}>나중에</Quiet>
          <Quiet disabled={respond.isPending} onClick={() => send('rejected')}>{proposal.mode === 'adjust' ? '그대로 둘게요' : '필요 없어요'}</Quiet>
        </div>
      </div>
      <details className="rounded-lg border px-4 py-3 text-sm @xl:col-span-2">
        <summary className="cursor-pointer font-medium">왜 추천했나요?</summary>
        <div className="mt-3 grid gap-2">
          <p><Badge>{basisBadge(proposal)}</Badge></p>
          <p className="leading-relaxed">{proposal.explanation.text}</p>
          <p className="text-xs text-muted-foreground">{certaintyNote(proposal)}</p>
        </div>
      </details>
    </CardContent>
  </Card>;
}
