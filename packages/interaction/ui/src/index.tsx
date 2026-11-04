import { useEffect, useState } from 'react';
import {
  ActivityIcon, Button, Card, EmptyState, HomeCard, PageHeading, useDeviceProfile,
  type FeatureEntry,
} from '@ruple/presentation';
import {
  activeStatuses, executionSteps, formatDate, formatShortDate, formatTime, nextStatus, sampleExecution,
  samplePast, sampleToday, statusLabel, type ExecutionSample, type ExecutionStatus, type LongCycleAlert,
} from './sample-data';
import { alertActions, useAlertStore } from './alert-store';

// 공통 모듈에 토스트가 없어 임시로 둔다. automation-ui의 것과 같은 모양. 🚧 공통으로 올릴지 진민과 상의.
function Toast() {
  const { notice } = useAlertStore();
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => alertActions.clearNotice(notice.id), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return <div className="pointer-events-none fixed inset-x-4 bottom-[calc(var(--nav-item-height)+2rem)] z-30 flex justify-center landscape:bottom-6 landscape:left-[calc(var(--rail-width)+1rem)]">
    <p role="status" className="rounded-[var(--control-radius)] bg-primary px-4 py-3 text-sm text-primary-foreground shadow-lg">{notice.text}</p>
  </div>;
}

const stepOrder: ExecutionStatus[] = ['requested', 'accepted', 'in_progress', 'succeeded'];

function useExecutionDemo() {
  const [execution, setExecution] = useState(sampleExecution);
  // 차량에서 "닫기"를 누르면 안내 중 화면을 치우고 오늘 목록으로 돌아간다. 상태는 그대로.
  const [dismissed, setDismissed] = useState(false);
  const advance = () => setExecution((current) => {
    const status = nextStatus(current.status);
    if (!status) return current;
    return { ...current, status, reportedAt: { ...current.reportedAt, [status]: new Date().toISOString() } };
  });
  // 나중에 = 연기. 실행 건은 예정으로 돌아간다. 🚧 연기 간격은 M4 알림 정책 미정.
  const postpone = () => setExecution((current) => ({ ...current, status: 'planned' }));
  // 🚧 실패한 건의 재시도 정책은 M4 미정. 목업은 다시 차량 전달 대기로 보낸다.
  const retry = () => setExecution((current) => ({ ...current, status: 'requested', reportedAt: { requested: new Date().toISOString() } }));
  const reset = () => { setExecution(sampleExecution); setDismissed(false); };
  return { execution, dismissed, advance, postpone, retry, dismiss: () => setDismissed(true), reset };
}

const rowClass = 'grid grid-cols-[5rem_minmax(0,1fr)] gap-x-4 gap-y-2';
const labelClass = 'text-sm text-muted-foreground';

export function ExecutionTimeline({ execution }: { execution: ExecutionSample }) {
  const reached = stepOrder.indexOf(execution.status);
  return <ol className="grid">
    {executionSteps.map((step, index) => {
      const done = index <= reached;
      const current = index === reached;
      const last = index === executionSteps.length - 1;
      const at = execution.reportedAt[step.status];
      return <li key={step.status} aria-current={current ? 'step' : undefined}
        className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3">
        {/* 선은 점 아래 끝에서 다음 점 위 끝까지 이어진다. 다음 점의 위 여백(mt-1.5)만큼 아래로 더 뻗는다. */}
        <div className="relative flex flex-col items-center">
          <span aria-hidden="true" className={`relative z-10 mt-1.5 size-3 rounded-full ${done ? 'bg-foreground' : 'border-2 border-border bg-card'}`} />
          {!last && <span aria-hidden="true" className={`absolute top-[1.125rem] -bottom-1.5 w-0.5 ${index < reached ? 'bg-foreground' : 'bg-border'}`} />}
        </div>
        <div className={`grid gap-1 ${last ? '' : 'pb-5'} ${done ? '' : 'text-muted-foreground'}`}>
          <div className="flex items-baseline justify-between gap-3">
            <span className={current ? 'font-semibold' : 'font-medium'}>{step.label}</span>
            {at && <span className="text-sm text-muted-foreground tabular-nums">{formatTime(at)}</span>}
          </div>
          {current && <p className="text-sm text-muted-foreground">{step.description}</p>}
        </div>
      </li>;
    })}
  </ol>;
}

function ChevronIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="m6 9 6 6 6-6" />
  </svg>;
}

// 오늘 실행 건 하나에 카드 하나: 시각, 루틴, 상태. 진행 중이면 아래에 타임라인.
function TodayCard({ execution }: { execution: ExecutionSample }) {
  const active = activeStatuses.includes(execution.status);
  return <li data-testid="execution-row"><Card className="grid gap-4 border-0 p-6">
    <div className="flex items-baseline gap-4">
      <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{formatTime(execution.scheduledAt)}</span>
      <span className="min-w-0 flex-1 truncate font-medium">{execution.routineName}</span>
      <span className="shrink-0 text-sm text-muted-foreground">{statusLabel[execution.status]}</span>
    </div>
    {active && <div className="pl-[calc(3rem+1rem)]"><ExecutionTimeline execution={execution} /></div>}
  </Card></li>;
}

export function TodayExecutions({ executions }: { executions: ExecutionSample[] }) {
  if (!executions.length) return <EmptyState title="오늘 예정된 실행이 없어요" description="루틴이 켜져 있으면 실행 시각에 맞춰 여기에 나타나요." />;
  return <ul data-testid="today-list" className="grid gap-4">
    {executions.map((execution) => <TodayCard key={execution.id} execution={execution} />)}
  </ul>;
}

// 지난 실행 한 건은 두 줄: 날짜·시각 / 루틴(말줄임)과 결과. 한 카드 안에서 구분선으로 나눈다.
function PastRow({ execution }: { execution: ExecutionSample }) {
  const failed = execution.status === 'failed';
  return <li data-testid="past-row" className="flex items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
    <div className="grid min-w-0 gap-1">
      <span className="text-sm text-muted-foreground tabular-nums">{formatShortDate(execution.scheduledAt)} {formatTime(execution.scheduledAt)}</span>
      <span className="truncate font-medium">{execution.routineName}</span>
    </div>
    <span className={`shrink-0 text-sm ${failed ? 'text-destructive' : 'text-muted-foreground'}`}>{statusLabel[execution.status]}</span>
  </li>;
}

const PAST_PAGE = 20;

// 🚧 지난 실행 기록은 11.15 범위에서 생략 가능. 접어 두고 결과만 보여준다. 공통 모듈에 접기 컴포넌트는 없다.
// 기록은 계속 쌓이므로 20건씩 "더 보기"로 이어 붙인다. 🚧 서버 조회 계약(시각 기준 커서)과 보관 기간은 미정.
export function PastExecutions({ executions }: { executions: ExecutionSample[] }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(PAST_PAGE);
  return <section aria-labelledby="past-heading" className="grid gap-4">
    <div className="flex items-center justify-between gap-4">
      <h2 id="past-heading" className="text-sm font-medium text-muted-foreground">지난 실행 {executions.length}건</h2>
      <Button variant="ghost" size="sm" aria-expanded={open} aria-controls="past-list" aria-label={open ? '지난 실행 접기' : '지난 실행 펼치기'}
        className="-my-2 -mr-3 px-3 text-muted-foreground" onClick={() => setOpen((value) => !value)}>
        <ChevronIcon className={open ? 'size-5 rotate-180' : 'size-5'} />
      </Button>
    </div>
    {open && <Card id="past-list" className="grid gap-4 border-0 p-6">
      <ul className="divide-y">
        {executions.slice(0, shown).map((execution) => <PastRow key={execution.id} execution={execution} />)}
      </ul>
      {executions.length > shown && <Button variant="secondary" size="sm" onClick={() => setShown((value) => value + PAST_PAGE)}>더 보기</Button>}
    </Card>}
  </section>;
}

export function LongCycleAlertCard({ alert }: { alert: LongCycleAlert }) {
  return <Card data-testid="alert-card" className="grid gap-6 border-0 p-6">
    <h3 className="text-xl font-semibold">{alert.title}</h3>
    <dl className={rowClass}>
      <dt className={labelClass}>장소</dt><dd>{alert.placeName}</dd>
      <dt className={labelClass}>마지막 방문</dt><dd>{formatDate(alert.lastVisitedAt)}</dd>
      <dt className={labelClass}>주기</dt><dd>{alert.intervalLabel}</dd>
    </dl>
    <div className="grid grid-cols-2 gap-3">
      <Button variant="secondary" onClick={() => alertActions.snooze(alert.id)}>다음에</Button>
      <Button onClick={() => alertActions.resolve(alert.id)}>다녀왔어요</Button>
    </div>
  </Card>;
}

// 차량 기본 화면: 오늘 길안내 목록. 알림이 있으면 맨 위에 크게. 실패한 건은 다시 시도할 수 있다.
export function CarTodayView({ executions, onRetry }: { executions: ExecutionSample[]; onRetry: (id: string) => void }) {
  const { alerts } = useAlertStore();
  return <div className="grid gap-8 break-keep" data-testid="car-today">
    <Toast />
    {alerts.map((alert) => <Card key={alert.id} data-testid="alert-card" className="grid gap-6 border-0 p-8">
      <div className="grid gap-2">
        <h2 className="text-3xl font-semibold">{alert.title}</h2>
        <p className="text-xl text-muted-foreground">{alert.placeName}, 마지막 방문 {formatDate(alert.lastVisitedAt)}</p>
      </div>
      <div className="grid max-w-2xl grid-cols-2 gap-6">
        <Button size="lg" variant="secondary" onClick={() => alertActions.snooze(alert.id)}>다음에</Button>
        <Button size="lg" onClick={() => alertActions.resolve(alert.id)}>다녀왔어요</Button>
      </div>
    </Card>)}
    <h2 className="text-xl font-medium text-muted-foreground">오늘 길안내</h2>
    {executions.length
      ? <ul className="grid gap-4">
        {executions.map((execution) => {
          const failed = execution.status === 'failed';
          return <li key={execution.id} data-testid="execution-row">
            <Card className="flex items-center gap-8 border-0 p-8">
              <span className="shrink-0 text-2xl text-muted-foreground tabular-nums">{formatTime(execution.scheduledAt)}</span>
              <span className="min-w-0 flex-1 truncate text-2xl font-semibold">{execution.routineName}</span>
              <span className={`shrink-0 text-xl ${failed ? 'text-destructive' : 'text-muted-foreground'}`}>{statusLabel[execution.status]}</span>
              {failed && <Button size="lg" variant="secondary" className="shrink-0" onClick={() => onRetry(execution.id)}>다시 시도</Button>}
            </Card>
          </li>;
        })}
      </ul>
      : <EmptyState title="오늘 예정된 길안내가 없어요" description="루틴이 켜져 있으면 실행 시각에 맞춰 여기에 나타나요." />}
  </div>;
}

function CarExecutionView({ execution, onAdvance, onPostpone, onDismiss }: {
  execution: ExecutionSample; onAdvance: () => void; onPostpone: () => void; onDismiss: () => void;
}) {
  const started = stepOrder.indexOf(execution.status) >= stepOrder.indexOf('in_progress');
  // 길안내 확인이 먼저. 장주기 알림은 이 건을 처리한 뒤 오늘 목록에서 보여준다. 🚧 차량 팝업 여부·시점은 M4 알림 정책 미정.
  return <div className="grid gap-12 break-keep" data-testid="car-execution">
    <Toast />
    <div className="grid gap-6">
      <h1 className="text-4xl leading-tight font-semibold tracking-tight">
        {started ? `${execution.placeName}로 안내 중` : `${execution.placeName}로 길안내를 시작할까요?`}
      </h1>
      <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-6 gap-y-3 text-xl">
        <dt className="text-muted-foreground">목적지</dt><dd>{execution.placeAddress}</dd>
        <dt className="text-muted-foreground">출발 예정</dt><dd>{formatTime(execution.scheduledAt)}</dd>
      </dl>
      {started && <p className="text-xl text-muted-foreground">내비 화면으로 넘어가면 이 화면은 닫혀요.</p>}
    </div>
    {/* 버튼은 운전석(왼쪽)에서 손이 닿는 폭 안에 둔다. 본문은 화면 폭을 따라 넓어진다. */}
    {started
      ? <div className="grid max-w-md"><Button size="lg" variant="secondary" onClick={onDismiss}>닫기</Button></div>
      : <div className="grid max-w-2xl grid-cols-2 gap-6">
        <Button size="lg" variant="secondary" onClick={onPostpone}>나중에</Button>
        <Button size="lg" onClick={() => { onAdvance(); onAdvance(); }}>길안내 시작</Button>
      </div>}
    <p className="sr-only" role="status">{statusLabel[execution.status]}</p>
  </div>;
}

export function InteractionPage() {
  const device = useDeviceProfile();
  const { execution, dismissed, advance, postpone, retry, dismiss } = useExecutionDemo();
  const { alerts } = useAlertStore();
  const today = sampleToday.map((item) => (item.id === execution.id ? execution : item));
  if (device === 'car') {
    // 차량 전달 대기~안내 중인 건이 있으면 그 화면을 먼저. 닫았거나 없으면 오늘 목록.
    const interrupting = activeStatuses.includes(execution.status) && !dismissed;
    return interrupting
      ? <CarExecutionView execution={execution} onAdvance={advance} onPostpone={postpone} onDismiss={dismiss} />
      : <CarTodayView executions={today} onRetry={retry} />;
  }
  return <div className="grid gap-10 break-keep">
    <PageHeading title="실행과 알림" />
    {/* 🚧 장주기 알림을 11.15 범위에 넣을지 미정. 우상단 알림 아이콘은 셸(기초팀) 변경이라 진민에게 요청. 알림이 없으면 자리를 비워 둔다. */}
    {alerts.map((alert) => <LongCycleAlertCard key={alert.id} alert={alert} />)}
    <Toast />
    <section aria-labelledby="today-heading" className="grid gap-4">
      <h2 id="today-heading" className="text-sm font-medium text-muted-foreground">오늘</h2>
      <TodayExecutions executions={today} />
    </section>
    <PastExecutions executions={samplePast} />
  </div>;
}

// 홈 카드. 서버 연결 전이라 뱃지는 "연결 전"으로 두고, 목업 샘플의 최근 실행 건을 설명에 보여준다. 🚧 실행 조회 계약 뒤 조회로 바꾼다.
function RecentRunCard() {
  const latest = [...samplePast, sampleExecution].sort((a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime())[0];
  return <HomeCard title="최근 실행 상태" status="연결 전"
    description={`${formatShortDate(latest.scheduledAt)} ${formatTime(latest.scheduledAt)} ${latest.routineName} · ${statusLabel[latest.status]}`}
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
