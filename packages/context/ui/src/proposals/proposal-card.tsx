import { ApiError, apiErrorDetails } from '@ruple/platform-client';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, InputField } from '@ruple/presentation';
import { useRef, useState, type FormEvent } from 'react';
import { newCommandId, useRespondToProposal, type Modification, type Proposal, type ResponseKind, type ResponseResult } from './api';

const weekdayNames = ['월', '화', '수', '목', '금', '토', '일'];

function weekdaysText(days: number[]) {
  const sorted = [...days].sort();
  if (sorted.join() === '1,2,3,4,5') return '평일';
  return sorted.map((day) => weekdayNames[day - 1]).join('·');
}
const intervalText = (days: number) => (days < 60 ? `${Math.round(days / 7)}주` : `${Math.round(days / 30)}달`);
const seoulDate = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', ...options }).format(new Date(iso));

export function proposalTitle(proposal: Proposal) {
  const place = proposal.place.name ?? '이 장소';
  if (proposal.routineKind === 'commute') return `${place} 출근`;
  if (proposal.routineKind === 'accumulation') return `${place} 챙기기`;
  return '엔진오일 교체 챙기기';
}

function adjustmentSummary(proposal: Proposal) {
  if (proposal.routineKind === 'maintenance' || !proposal.adjustment) return null;
  const { from, reason } = proposal.adjustment;
  if (proposal.routineKind === 'commute') {
    return reason === 'drift' ? `출발 ${from.departure} → ${proposal.condition.departureLocalTime}` : `지금 ${from.departure} 출발`;
  }
  return `${intervalText(from.intervalDays as number)}마다 → ${intervalText(proposal.condition.intervalDays as number)}마다`;
}

function summaryOf(proposal: Proposal) {
  const adjustment = adjustmentSummary(proposal);
  if (adjustment) return adjustment;
  if (proposal.routineKind === 'commute') {
    const { weekdays, departureLocalTime } = proposal.condition;
    return `${weekdaysText(weekdays)} ${departureLocalTime ? `${departureLocalTime} 출발` : '출발 시각 미정'}`;
  }
  if (proposal.routineKind === 'accumulation') {
    const { intervalDays, nextDueAt } = proposal.condition;
    if (intervalDays === null) return '방문 간격을 골라 주세요';
    const next = nextDueAt ? ` · 다음 예상 ${seoulDate(nextDueAt, { month: 'long', day: 'numeric' })}` : '';
    return `${intervalText(intervalDays)}마다${next}`;
  }
  return `다음 교체 ${seoulDate(proposal.condition.nextDueAt, { year: 'numeric', month: 'long' })}쯤`;
}

function basisBadge(proposal: Proposal) {
  if (proposal.mode === 'adjust') return '조정 제안';
  if (proposal.routineKind === 'commute') {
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

/** The first answer needs input when the proposal has no value to approve yet. */
const needsInput = (proposal: Proposal) => (proposal.routineKind === 'commute'
  ? proposal.condition.departureLocalTime === null || (proposal.adjustment !== undefined && proposal.adjustment.reason !== 'drift')
  : proposal.routineKind === 'accumulation' && proposal.condition.intervalDays === null);

function CommuteEditor({ proposal, pending, onSubmit }: {
  proposal: Extract<Proposal, { routineKind: 'commute' }>; pending: boolean; onSubmit: (change: Modification) => void;
}) {
  const [time, setTime] = useState(proposal.condition.departureLocalTime ?? '');
  const [days, setDays] = useState(proposal.condition.weekdays);
  const [error, setError] = useState<string>();
  const toggle = (day: number) => setDays((now) => (now.includes(day) ? now.filter((d) => d !== day) : [...now, day]));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!time) { setError('출발 시각을 입력해 주세요.'); return; }
    if (!days.length) { setError('요일을 하나 이상 골라 주세요.'); return; }
    const change: Modification = {};
    if (time !== proposal.condition.departureLocalTime) change.departureLocalTime = time;
    if ([...days].sort().join() !== [...proposal.condition.weekdays].sort().join()) change.weekdays = [...days].sort();
    if (!Object.keys(change).length) { setError('바뀐 내용이 없어요.'); return; }
    setError(undefined);
    onSubmit(change);
  };
  return <form onSubmit={submit} noValidate className="grid gap-4">
    <InputField label="출발 시각" type="time" value={time} onChange={(event) => setTime(event.target.value)} error={error} />
    <fieldset className="grid gap-2">
      <legend className="text-sm font-medium">요일</legend>
      <div className="flex flex-wrap gap-2">
        {weekdayNames.map((name, index) => <Button key={name} size="sm" variant={days.includes(index + 1) ? 'primary' : 'secondary'}
          aria-pressed={days.includes(index + 1)} onClick={() => toggle(index + 1)}>{name}</Button>)}
      </div>
    </fieldset>
    <Button type="submit" pending={pending}>이대로 승인</Button>
  </form>;
}

function IntervalEditor({ proposal, pending, onSubmit }: {
  proposal: Extract<Proposal, { routineKind: 'accumulation' }>; pending: boolean; onSubmit: (change: Modification) => void;
}) {
  const [days, setDays] = useState(proposal.condition.intervalDays === null ? '' : String(proposal.condition.intervalDays));
  const [error, setError] = useState<string>();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = Number(days);
    if (!Number.isInteger(value) || value < 14 || value > 365) { setError('14일에서 365일 사이로 입력해 주세요.'); return; }
    if (value === proposal.condition.intervalDays) { setError('바뀐 내용이 없어요.'); return; }
    setError(undefined);
    onSubmit({ intervalDays: value });
  };
  return <form onSubmit={submit} noValidate className="grid gap-4">
    {proposal.condition.choicesDays && <div className="flex flex-wrap gap-2">
      {proposal.condition.choicesDays.map((choice) => <Button key={choice} size="sm"
        variant={days === String(choice) ? 'primary' : 'secondary'} aria-pressed={days === String(choice)}
        onClick={() => setDays(String(choice))}>{intervalText(choice)}</Button>)}
    </div>}
    <InputField label="방문 간격(일)" type="number" inputMode="numeric" min={14} max={365} value={days}
      onChange={(event) => setDays(event.target.value)} error={error} />
    <Button type="submit" pending={pending}>이대로 승인</Button>
  </form>;
}

export function ProposalCard({ proposal, onAnswered }: {
  proposal: Proposal; onAnswered: (result: ResponseResult) => void;
}) {
  const respond = useRespondToProposal();
  const mustEdit = needsInput(proposal);
  const editable = proposal.routineKind !== 'maintenance';
  const [editing, setEditing] = useState(mustEdit);
  // A resend after no answer uses the same key, so the server records the answer once.
  const sent = useRef<{ answer: string; commandId: string } | null>(null);

  function send(response: ResponseKind, modification?: Modification) {
    const answer = JSON.stringify({ response, modification });
    if (sent.current?.answer !== answer) sent.current = { answer, commandId: newCommandId() };
    respond.mutate({ proposalId: proposal.proposalId, body: {
      commandId: sent.current.commandId, version: proposal.version, response, ...(modification ? { modification } : {}),
    } }, {
      onSuccess: (result) => { sent.current = null; onAnswered(result); },
      onError: (error) => { if (error instanceof ApiError && error.kind === 'http') sent.current = null; },
    });
  }
  const failure = respond.error ? apiErrorDetails(respond.error) : null;
  const badge = basisBadge(proposal);

  return <Card>
    <CardHeader>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>{proposalTitle(proposal)}</CardTitle>
        <div className="flex flex-wrap gap-2">
          {proposal.includesSynthetic && <Badge tone="warning">시험 자료</Badge>}
          {badge && <Badge>{badge}</Badge>}
        </div>
      </div>
      <CardDescription>{summaryOf(proposal)}</CardDescription>
    </CardHeader>
    <CardContent className="grid gap-4">
      <p className="leading-relaxed">{proposal.explanation.text}</p>
      <p className="text-xs text-muted-foreground">{certaintyNote(proposal)}</p>
      {editing && proposal.routineKind === 'commute'
        && <CommuteEditor proposal={proposal} pending={respond.isPending} onSubmit={(change) => send('approved_modified', change)} />}
      {editing && proposal.routineKind === 'accumulation'
        && <IntervalEditor proposal={proposal} pending={respond.isPending} onSubmit={(change) => send('approved_modified', change)} />}
      {failure && <div role="alert" className="grid gap-1 text-sm text-destructive">
        <p>{failure.message}</p>
        {failure.requestId && <p className="break-all text-muted-foreground">문의 번호: {failure.requestId}</p>}
      </div>}
      <div className="flex flex-wrap gap-2">
        {!editing && <Button pending={respond.isPending} onClick={() => send('approved')}>승인</Button>}
        {editable && !mustEdit && <Button variant="secondary" disabled={respond.isPending}
          onClick={() => setEditing((open) => !open)}>{editing ? '고치기 닫기' : '고치기'}</Button>}
        <Button variant="ghost" disabled={respond.isPending} onClick={() => send('postponed')}>나중에</Button>
        <Button variant="ghost" disabled={respond.isPending} onClick={() => send('rejected')}>{proposal.mode === 'adjust' ? '그대로 둘게요' : '거절'}</Button>
      </div>
    </CardContent>
  </Card>;
}
