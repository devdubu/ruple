import { useEffect, useState, type ReactNode } from 'react';
import { apiErrorDetails } from '@ruple/platform-client';
import {
  ActivityIcon, Art, AsyncContent, Button, CancelledIcon, Card, ClockIcon, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle,
  DoneIcon, EmptyState, ErrorState, GuidanceIcon, HomeCard, LoadingState, PageHeading, PausedIcon, PlaceIcon, ReminderIcon, WarningIcon, art, placeArt,
  useDeviceProfile, type FeatureEntry,
} from '@ruple/presentation';
import { useAlerts, useCommandRunner, useExecutionSource, useTodayExecutions, useVehicleCancelSync } from './data';
import {
  alertTitle, executionSteps, formatDateTime, formatShortDate, formatTime, isActive, isGuidancePrompt, isOpenAlert, isPlace, placeAddress, placeName,
  reportedAt, statusText, statusTone, withRo, type Execution, type ExecutionStatus, type StatusTone,
} from './model';
import { clearNotice, useNotice } from './notice';
import type { ExecutionSource } from './sources';

export { ExecutionSourceProvider, alertsKey, mockExecutions, todayKey, useAlerts, useExecutionSource, type DataSourceMode } from './data';
export * from './model';
export type { ExecutionSource } from './sources';

// 공통 모듈에 토스트가 없어 임시로 둔다. automation-ui의 것과 같은 모양·위치. 🚧 공통 모듈로 올리는 것은 두 트랙 검토 후.
function Toast() {
  const notice = useNotice();
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => clearNotice(notice.id), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  // 창 위쪽에 띄운다. 절반 폭 차량 창에서는 행동 버튼이 창 바닥에 오므로 아래쪽 토스트가 버튼을 덮는다. 가로 창은 오른쪽 위가 비어 있다.
  return <div className="pointer-events-none fixed inset-x-4 top-[calc(var(--top-bar-height)+1rem)] z-30 flex justify-center landscape:top-4 landscape:right-4 landscape:left-auto landscape:justify-end">
    <p role="status" className="rounded-[var(--control-radius)] bg-primary px-4 py-3 text-sm text-primary-foreground shadow-lg">{notice.text}</p>
  </div>;
}

const stepOrder: ExecutionStatus[] = ['requested', 'accepted', 'in_progress', 'succeeded'];

export interface ExecutionCommands {
  snooze: (execution: Execution) => void;
  confirmNow: (execution: Execution) => void;
  cancel: (execution: Execution) => void;
  retry: (execution: Execution) => void;
  /** 차량 앱 대역. 차량 화면이 길안내 시작 보고를 올린다. 보고가 받아들여졌으면 true. 🚧 실제 차량 앱이 생기면 그쪽이 한다 */
  start?: (execution: Execution) => Promise<boolean>;
  /** 차량 앱 대역. 길안내 종료 보고. 도착이 아니다 */
  finish?: (execution: Execution) => Promise<boolean>;
  /** 목업에서만 있다. 알림형 건의 "다녀왔어요" */
  resolve?: (execution: Execution) => void;
}

function useExecutionCommands(): ExecutionCommands {
  const source = useExecutionSource();
  const run = useCommandRunner();
  const { vehicle, resolve } = source;
  return {
    snooze: (execution) => { void run(() => source.command(execution.id, 'snooze'), (next) => (next.snoozedUntil ? `${formatDateTime(next.snoozedUntil)}에 다시 알려 드려요.` : '다음에 다시 알려 드려요.')); },
    // 서버는 이 명령으로 건을 due로 돌리고, 실제 요청은 다음 판정 주기에 나간다. 보냈다고 단정하지 않는다.
    confirmNow: (execution) => { void run(() => source.command(execution.id, 'confirm-now'), () => (execution.action.type === 'navigate' ? '곧 차량에 길안내를 요청해요.' : '곧 알림을 보내요.')); },
    cancel: (execution) => { void run(() => source.command(execution.id, 'cancel'), (next) => (next.status === 'cancelled' ? '취소했어요.' : '취소 요청을 보냈어요. 차량이 확인하면 취소돼요.')); },
    retry: (execution) => { void run(() => source.command(execution.id, 'retry'), () => '다시 차량에 요청했어요.'); },
    start: vehicle ? async (execution) => (await run(() => vehicle.start(execution.id), () => '길안내를 시작했어요.')) !== undefined : undefined,
    finish: vehicle ? async (execution) => (await run(() => vehicle.finish(execution.id), () => '길안내를 종료했어요.')) !== undefined : undefined,
    resolve: resolve ? (execution) => { void run(() => resolve(execution.id), () => '확인했어요. 다음 알림은 루틴 주기에 맞춰 잡혀요.'); } : undefined,
  };
}

// 카드 앞의 그림. 장소 종류(집·회사)를 먼저 보고, 없으면 장소·루틴 이름(세차·마트 등)에서 고른다. 루틴 화면과 같은 규칙이다.
function executionArt(execution: Execution): string {
  if (!isPlace(execution.target)) return art.maintenance;
  return placeArt(execution.target.category, `${execution.target.name} ${execution.routineName}`, execution.action.type === 'notify' ? art.calendar : art.place);
}

const toneClass: Record<StatusTone, string> = {
  waiting: 'bg-primary/10 text-primary',
  moving: 'bg-primary text-primary-foreground',
  done: 'bg-success/10 text-success',
  stopped: 'bg-muted text-muted-foreground',
  problem: 'bg-danger-surface text-destructive',
  paused: 'bg-warning-surface text-warning',
};

// 상태 알약. 아이콘과 색이 먼저 읽히고 말은 짧게 붙는다. 길안내는 내비 화살표, 알림은 종으로 "보낸 뒤"를 나눈다.
function StatusPill({ execution, large }: { execution: Execution; large?: boolean }) {
  const tone = statusTone(execution);
  const Icon = tone === 'moving' ? (execution.action.type === 'notify' ? ReminderIcon : GuidanceIcon)
    : tone === 'done' ? DoneIcon : tone === 'stopped' ? CancelledIcon : tone === 'problem' ? WarningIcon : tone === 'paused' ? PausedIcon : ClockIcon;
  return <span data-tone={tone} className={`inline-flex shrink-0 items-center rounded-full font-semibold ${large ? 'gap-2 px-4 py-1.5 text-xl' : 'gap-1.5 px-2.5 py-1 text-sm'} ${toneClass[tone]}`}>
    <Icon aria-hidden="true" className={large ? 'size-5' : 'size-4'} /><span>{statusText(execution)}</span>
  </span>;
}

// 장소 한 줄. 이름에 이미 들어 있는 장소(기본 이름 "회사까지 길안내")는 다시 쓰지 않는다.
function placeHint(execution: Execution, title: string): string | null {
  if (!isPlace(execution.target)) return null;
  const name = placeName(execution);
  return name && !title.includes(name) ? name : null;
}

// 카드 윗줄(시각 | 이름 | 상태)과 같은 열에 맞춘다. 단계 시각은 왼쪽 시각 칸에, 점은 이름이 시작하는 자리에, 단계 이름은 그 옆에.
export function ExecutionTimeline({ execution }: { execution: Execution }) {
  const reached = stepOrder.indexOf(execution.status);
  const at = reportedAt(execution);
  return <ol className="grid">
    {executionSteps.map((step, index) => {
      const done = index <= reached;
      const current = index === reached;
      const last = index === executionSteps.length - 1;
      const time = at[step.status];
      return <li key={step.status} aria-current={current ? 'step' : undefined}
        className="grid grid-cols-[3rem_1.25rem_minmax(0,1fr)] gap-x-4">
        <span className="text-sm leading-6 text-muted-foreground tabular-nums">{time ? formatTime(time) : ''}</span>
        {/* 선은 점 아래 끝에서 다음 점 위 끝까지 이어진다. 다음 점의 위 여백(mt-1.5)만큼 아래로 더 뻗는다. */}
        <div className="relative flex flex-col items-center">
          <span aria-hidden="true" className={`relative z-10 mt-1.5 size-3 rounded-full ${done ? 'bg-foreground' : 'border-2 border-border bg-card'}`} />
          {!last && <span aria-hidden="true" className={`absolute top-[1.125rem] -bottom-1.5 w-0.5 ${index < reached ? 'bg-foreground' : 'bg-border'}`} />}
        </div>
        <div className={`grid gap-1 ${last ? '' : 'pb-5'} ${done ? '' : 'text-muted-foreground'}`}>
          <span className={current ? 'font-semibold' : 'font-medium'}>{step.label}</span>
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

// 서버가 허용한 명령만 버튼으로. 서버는 요청 때 다시 검사한다.
// 오른쪽 정렬로 "지금 길안내"(알림 건은 "다음에"와 "지금 알림") 다음에 작은 회색 "취소". 취소는 확인창을 거친다.
// 길안내 건에는 "다음에"가 없다. 연기 간격(기본 7일)이 장주기 알림용이라 매일 도는 길안내를 일주일 멈추게 되어, 서버가 allowed.snooze를 false로 주고 요청도 409로 거부한다.
function CommandButtons({ execution, commands, onCancel }: { execution: Execution; commands: ExecutionCommands; onCancel: () => void }) {
  const { allowed } = execution;
  const notify = execution.action.type === 'notify';
  if (!allowed.snooze && !allowed.confirmNow && !allowed.retry && !allowed.cancel) return null;
  return <div className="flex flex-wrap items-center justify-end gap-2">
    {allowed.snooze && <Button variant="secondary" size="sm" onClick={() => commands.snooze(execution)}>다음에</Button>}
    {allowed.confirmNow && <Button variant="primary" size="sm" onClick={() => commands.confirmNow(execution)}>{notify ? '지금 알림' : '지금 길안내'}</Button>}
    {allowed.retry && <Button variant="primary" size="sm" onClick={() => commands.retry(execution)}>다시 시도</Button>}
    {allowed.cancel && <Button variant="secondary" size="sm" className="text-muted-foreground" onClick={onCancel}>취소</Button>}
  </div>;
}

// "취소"는 되돌릴 수 없어 한 번 확인한다. 차량에 이미 간 건은 요청만 보내는 것이므로 그렇게 적는다.
function CancelDialog({ execution, onConfirm, onClose }: { execution: Execution; onConfirm: () => void; onClose: () => void }) {
  const requested = isActive(execution);
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="border-0 break-keep">
      <DialogTitle>{requested ? '길안내 요청을 취소할까요?' : '오늘 실행을 취소할까요?'}</DialogTitle>
      <DialogDescription>
        {requested
          ? `${execution.routineName} 요청을 차량에 이미 보냈어요. 차량이 확인하면 취소돼요.`
          : `${execution.routineName} 루틴은 그대로 두고 오늘 실행만 취소해요.`}
      </DialogDescription>
      <DialogFooter>
        <DialogClose asChild><Button variant="secondary">돌아가기</Button></DialogClose>
        <Button onClick={() => { onConfirm(); onClose(); }}>취소하기</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

// 오늘 실행 건 하나에 카드 하나: 시각, 루틴, 상태. 진행 중이면 아래에 타임라인. 누를 수 있는 명령은 서버의 allowed를 따른다.
function TodayCard({ execution, commands }: { execution: Execution; commands: ExecutionCommands }) {
  const [confirming, setConfirming] = useState(false);
  return <li data-testid="execution-row" data-status={execution.status}><Card className="grid gap-4 border-0 p-5">
    <div className="flex items-center gap-3">
      <Art src={executionArt(execution)} size="xs" />
      <div className="grid min-w-0 flex-1">
        <span className="text-xl leading-tight font-bold tabular-nums">{formatTime(execution.dueAt)}</span>
        <span className="truncate text-sm font-medium text-muted-foreground">{execution.routineName}</span>
      </div>
      <StatusPill execution={execution} />
    </div>
    {isActive(execution) && <ExecutionTimeline execution={execution} />}
    {execution.status === 'snoozed' && execution.snoozedUntil && <p className="text-sm text-muted-foreground">{formatDateTime(execution.snoozedUntil)}에 다시 알려요.</p>}
    <CommandButtons execution={execution} commands={commands} onCancel={() => setConfirming(true)} />
    {confirming && <CancelDialog execution={execution} onConfirm={() => commands.cancel(execution)} onClose={() => setConfirming(false)} />}
  </Card></li>;
}

export function TodayExecutions({ executions, commands }: { executions: Execution[]; commands: ExecutionCommands }) {
  if (!executions.length) return <EmptyState title="오늘 예정된 실행이 없어요" description="루틴이 켜져 있으면 실행 시각에 맞춰 여기에 나타나요." />;
  return <ul data-testid="today-list" className="grid gap-4">
    {executions.map((execution) => <TodayCard key={execution.id} execution={execution} commands={commands} />)}
  </ul>;
}

// 지난 실행 한 건은 두 줄: 날짜·시각 / 루틴(말줄임)과 결과. 한 카드 안에서 구분선으로 나눈다.
function PastRow({ execution }: { execution: Execution }) {
  return <li data-testid="past-row" className="flex items-center gap-3 py-4 first:pt-0 last:pb-0">
    <Art src={executionArt(execution)} size="xs" />
    <div className="grid min-w-0 flex-1 gap-0.5">
      <span className="truncate font-medium">{execution.routineName}</span>
      <span className="text-sm text-muted-foreground tabular-nums">{formatShortDate(execution.dueAt)} {formatTime(execution.dueAt)}</span>
    </div>
    <StatusPill execution={execution} />
  </li>;
}

interface PastState { items: Execution[]; nextCursor: string | null; status: 'idle' | 'loading' | 'error'; error?: unknown }

// 🚧 지난 실행 기록은 11.15 범위에서 생략 가능. 접어 두고 결과만 보여준다. 공통 모듈에 접기 컴포넌트는 없다.
// 기록은 계속 쌓이므로 서버 커서로 20건씩 "더 보기"로 이어 붙인다. 펼칠 때 처음 읽는다. 🚧 보관 기간은 미정.
export function PastExecutions({ source }: { source: ExecutionSource }) {
  const [open, setOpen] = useState(false);
  const [past, setPast] = useState<PastState>({ items: [], nextCursor: null, status: 'idle' });
  const [loaded, setLoaded] = useState(false);
  const load = async (cursor?: string) => {
    setPast((current) => ({ ...current, status: 'loading', error: undefined }));
    try {
      const page = await source.listPast(cursor);
      setPast((current) => ({ items: cursor ? [...current.items, ...page.items] : page.items, nextCursor: page.nextCursor, status: 'idle' }));
      setLoaded(true);
    } catch (error) {
      setPast((current) => ({ ...current, status: 'error', error }));
    }
  };
  const toggle = () => {
    setOpen((value) => !value);
    if (!open && !loaded && past.status !== 'loading') void load();
  };
  const failure = apiErrorDetails(past.error);
  return <section aria-labelledby="past-heading" className="grid gap-4">
    <div className="flex items-center justify-between gap-4">
      <h2 id="past-heading" className="text-lg font-semibold">지난 실행</h2>
      <Button variant="ghost" size="sm" aria-expanded={open} aria-controls="past-list" aria-label={open ? '지난 실행 접기' : '지난 실행 펼치기'}
        className="-my-2 -mr-3 px-3 text-muted-foreground" onClick={toggle}>
        <ChevronIcon className={open ? 'size-5 rotate-180' : 'size-5'} />
      </Button>
    </div>
    {open && <div id="past-list" className="grid gap-4">
      {past.status === 'error' && <ErrorState message={failure.message} requestId={failure.requestId} onRetry={() => void load(past.items.length ? past.nextCursor ?? undefined : undefined)} />}
      {past.status === 'loading' && !loaded && <LoadingState label="지난 실행을 불러오고 있어요" />}
      {loaded && (past.items.length
        ? <Card className="grid gap-4 border-0 p-6">
          <ul className="divide-y">
            {past.items.map((execution) => <PastRow key={execution.id} execution={execution} />)}
          </ul>
          {past.nextCursor && <Button variant="secondary" size="sm" disabled={past.status === 'loading'} onClick={() => void load(past.nextCursor ?? undefined)}>더 보기</Button>}
        </Card>
        : <EmptyState title="지난 실행이 없어요" description="끝난 실행 건이 여기에 남아요." />)}
    </div>}
  </section>;
}

// 장주기 알림. 알림형 루틴의 끝나지 않은 실행 건이다. 차량 동작은 하지 않는다.
// 🚧 "다녀왔어요"의 해소 계약은 트랙 A 방문 판정과 맞춘 뒤. 지금은 목업에서만 되고, API 모드에서는 버튼을 두지 않는다(눌리지 않는 버튼을 보이지 않는다).
// 그림과 제목이 먼저, 장소·시각은 아이콘 한 줄. 라벨 행(장소·알림 시각)은 두지 않는다.
export function LongCycleAlertCard({ execution, commands }: { execution: Execution; commands: ExecutionCommands }) {
  const title = alertTitle(execution);
  const hint = placeHint(execution, title);
  return <Card data-testid="alert-card" className="grid gap-5 border-0 p-5">
    <div className="flex items-center gap-4">
      <Art src={executionArt(execution)} />
      <div className="grid min-w-0 flex-1 gap-1">
        <h3 className="text-xl leading-snug font-semibold">{title}</h3>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          {hint && <span className="inline-flex min-w-0 items-center gap-1"><PlaceIcon aria-hidden="true" className="size-4 shrink-0" /><span className="truncate">{hint}</span></span>}
          <span className="inline-flex items-center gap-1 tabular-nums"><ClockIcon aria-hidden="true" className="size-4 shrink-0" />{formatDateTime(execution.dueAt)}</span>
        </p>
      </div>
    </div>
    <div className={`grid gap-3 ${commands.resolve ? 'grid-cols-2' : 'grid-cols-1'}`}>
      <Button variant="secondary" disabled={!execution.allowed.snooze} onClick={() => commands.snooze(execution)}>다음에</Button>
      {commands.resolve && <Button onClick={() => commands.resolve?.(execution)}>다녀왔어요</Button>}
    </div>
  </Card>;
}

// 차량 기본 화면: 오늘 길안내 목록. 알림이 있으면 맨 위에 크게. 실패한 건은 다시 시도할 수 있다.
export function CarTodayView({ executions, alerts, commands }: { executions: Execution[]; alerts: Execution[]; commands: ExecutionCommands }) {
  // 열을 minmax(0,1fr)로 묶는다. 자동 열이면 카드가 제목 한 줄 폭(max-content)으로 늘어나 절반 폭 창을 넘친다.
  return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8 break-keep" data-testid="car-today">
    {alerts.map((alert) => <Card key={alert.id} data-testid="alert-card" className="grid gap-6 border-0 p-6 sm:p-8">
      <div className="flex items-center gap-6">
        <Art src={executionArt(alert)} size="lg" />
        <div className="grid min-w-0 gap-2">
          <h2 className="text-2xl font-semibold sm:text-3xl">{alertTitle(alert)}</h2>
          {placeHint(alert, alertTitle(alert)) && <p className="flex items-center gap-2 text-xl text-muted-foreground"><PlaceIcon aria-hidden="true" className="size-6 shrink-0" /><span className="truncate">{placeName(alert)}</span></p>}
        </div>
      </div>
      {/* 차량 창이 절반 폭(분할 1:1, 세로)이면 버튼을 세로로 쌓는다. 자동 열 계산은 좁은 창에서도 2열을 잡아 카드가 넘쳤다. */}
      <div className={`grid max-w-2xl grid-cols-1 gap-4 sm:gap-6 ${commands.resolve ? 'sm:grid-cols-2' : ''}`}>
        <Button size="lg" variant="secondary" className="order-last sm:order-none" disabled={!alert.allowed.snooze} onClick={() => commands.snooze(alert)}>다음에</Button>
        {commands.resolve && <Button size="lg" onClick={() => commands.resolve?.(alert)}>다녀왔어요</Button>}
      </div>
    </Card>)}
    <h2 className="text-xl font-medium text-muted-foreground">오늘 길안내</h2>
    {executions.length
      ? <ul className="grid gap-4">
        {executions.map((execution) => {
          return <li key={execution.id} data-testid="execution-row" data-status={execution.status}>
            {/* 그림 | 시각과 이름 | 상태. 좁은 창에서는 상태 알약이 이름 아래로 내려간다. 다시 시도는 넓은 창에서 같은 줄 끝, 좁은 창에서 아래 줄. */}
            <Card className="flex flex-wrap items-center gap-x-6 gap-y-4 border-0 p-6 sm:p-8">
              <Art src={executionArt(execution)} size="sm" />
              <div className="grid min-w-0 flex-1 basis-40 gap-1">
                <span className="text-3xl leading-tight font-bold tabular-nums">{formatTime(execution.dueAt)}</span>
                <span className="truncate text-2xl font-medium">{execution.routineName}</span>
              </div>
              <StatusPill execution={execution} large />
              {execution.allowed.retry && <Button size="lg" variant="secondary" className="w-full sm:w-auto" onClick={() => commands.retry(execution)}>다시 시도</Button>}
            </Card>
          </li>;
        })}
      </ul>
      : <EmptyState title="오늘 예정된 길안내가 없어요" description="루틴이 켜져 있으면 실행 시각에 맞춰 여기에 나타나요." />}
  </div>;
}

// 차량이 요청을 받은 뒤의 확인 화면. 버튼은 서버가 허용한 명령만. 이 화면이 차량 앱 대역이라 길안내 시작·종료를 interaction에 보고한다.
// 보고가 M4에 닿기 전에는 실행 건 상태가 그대로이므로, 이 화면에서 시작한 건은 서버가 따라올 때까지 안내 중으로 본다.
function CarExecutionView({ execution, commands, started: startedHere, onStarted, onDismiss }: {
  execution: Execution; commands: ExecutionCommands; started: boolean; onStarted: () => void; onDismiss: () => void;
}) {
  const started = execution.status === 'in_progress' || startedHere;
  const place = placeName(execution);
  const { allowed } = execution;
  const canStart = (execution.status === 'requested' || execution.status === 'accepted') && commands.start;
  // 길안내 확인이 먼저. 장주기 알림은 이 건을 처리한 뒤 오늘 목록에서 보여준다. 🚧 차량 팝업 여부·시점은 M4 알림 정책 미정.
  return <div className="grid gap-8 break-keep sm:gap-12" data-testid="car-execution">
    {/* 큰 그림과 질문 한 줄, 주소·시각은 아이콘 한 줄씩. 라벨 행(목적지·출발 예정)은 두지 않는다. */}
    <div className="flex items-center gap-6 sm:gap-8">
      <Art src={executionArt(execution)} size="lg" />
      <div className="grid min-w-0 gap-3">
        <h1 className="text-3xl leading-tight font-semibold tracking-tight sm:text-4xl">
          {started ? `${withRo(place)} 안내 중` : `${withRo(place)} 길안내를 시작할까요?`}
        </h1>
        <div className="grid gap-2 text-xl text-muted-foreground">
          {placeAddress(execution) && <p className="flex items-center gap-2"><PlaceIcon aria-hidden="true" className="size-6 shrink-0" /><span className="min-w-0">{placeAddress(execution)}</span></p>}
          <p className="flex items-center gap-2 tabular-nums"><ClockIcon aria-hidden="true" className="size-6 shrink-0" />{formatTime(execution.dueAt)}</p>
        </div>
      </div>
    </div>
    {!started && !canStart && !allowed.confirmNow && <p className="text-xl text-muted-foreground">차량 앱이 안내를 시작하면 여기에 표시돼요.</p>}
    {/* 버튼은 운전석(왼쪽)에서 손이 닿는 폭 안에 둔다. 본문은 화면 폭을 따라 넓어진다. */}
    {/* 절반 폭 창에서는 세로로 쌓고 주 버튼을 위에 둔다. 두 열이면 '오늘은 안 할게요'가 두 줄로 꺾이고, 쌓으면 아래 버튼이 창 밖으로 밀린다. */}
    {started
      ? <div className="grid max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6">
        <Button size="lg" variant="secondary" className="order-last sm:order-none" onClick={onDismiss}>닫기</Button>
        {commands.finish && <Button size="lg" onClick={() => { void commands.finish?.(execution); onDismiss(); }}>안내 종료</Button>}
      </div>
      : <div className="grid max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6">
        {allowed.cancel && <Button size="lg" variant="secondary" className="order-last sm:order-none" onClick={() => { commands.cancel(execution); onDismiss(); }}>오늘은 안 할게요</Button>}
        {allowed.confirmNow
          ? <Button size="lg" onClick={() => commands.confirmNow(execution)}>지금 시작</Button>
          : canStart && <Button size="lg" onClick={() => { void commands.start?.(execution).then((ok) => { if (ok) onStarted(); }); }}>길안내 시작</Button>}
      </div>}
    <p className="sr-only" role="status">{statusText(execution)}</p>
  </div>;
}

export function InteractionPage() {
  const device = useDeviceProfile();
  const source = useExecutionSource();
  const query = useTodayExecutions();
  const alertQuery = useAlerts();
  const commands = useExecutionCommands();
  // 차량에서 "닫기"나 취소 요청을 누른 건은 이 화면에서 치운다. 상태는 서버가 정한다.
  const [dismissed, setDismissed] = useState<string[]>([]);
  // 이 차량 화면에서 길안내 시작을 보고한 건. 보고가 M4에 닿아 상태가 바뀔 때까지 안내 중으로 보여준다.
  const [started, setStarted] = useState<string[]>([]);
  // 폰에서 취소한 건. 차량 앱 대역으로서 취소를 확정했으니 서버 상태가 따라오기 전에 확인 화면에서 치운다.
  const cancelled = useVehicleCancelSync();
  const failure = apiErrorDetails(query.error);
  const content = (render: (today: Execution[]) => ReactNode) => <AsyncContent data={query.data} isPending={query.isPending} isError={query.isError}
    fetchStatus={query.fetchStatus} errorMessage={failure.message} requestId={failure.requestId} onRetry={() => void query.refetch()}>{render}</AsyncContent>;
  // 알림은 기기에 전달된 것을 따로 읽는다. 읽지 못한 것은 없는 것과 다르므로 알린다.
  const alerts = alertQuery.data ?? [];
  const alertFailure = apiErrorDetails(alertQuery.error);
  const alertError = alertQuery.isError
    ? <ErrorState message={alertFailure.message} requestId={alertFailure.requestId} onRetry={() => void alertQuery.refetch()} /> : null;
  if (device === 'car') {
    // 열을 minmax(0,1fr)로 묶어야 절반 폭 창(분할 1:1)에서 안쪽 묶음이 제목 한 줄 폭으로 늘어나 넘치지 않는다.
    return <div className="grid grid-cols-[minmax(0,1fr)] gap-8 break-keep">
      <Toast />
      {content((today) => {
        const prompt = today.find((execution) => isGuidancePrompt(execution) && !dismissed.includes(execution.id) && !cancelled.includes(execution.id));
        if (prompt) return <CarExecutionView execution={prompt} commands={commands} started={started.includes(prompt.id)}
          onStarted={() => setStarted((ids) => [...ids, prompt.id])} onDismiss={() => setDismissed((ids) => [...ids, prompt.id])} />;
        return <>
          {alertError}
          {/* 차량이 취소를 보고한 건은 서버가 따라오기 전에도 취소로 보여준다. 안내 시작 때와 같은 방식이다. */}
          <CarTodayView executions={today.filter((execution) => !isOpenAlert(execution)).map((execution) => (cancelled.includes(execution.id) ? { ...execution, status: 'cancelled' as const } : execution))}
            alerts={alerts} commands={commands} />
        </>;
      })}
    </div>;
  }
  // 제목·소제목 크기와 간격은 트랙 A 화면(추천 루틴)과 같게 둔다. 제목 아래 설명 줄은 두지 않는다(글을 줄여 그림이 먼저 읽히게).
  return <div className="grid gap-8 break-keep">
    <PageHeading title="실행과 알림" />
    <Toast />
    {/* 🚧 우상단 알림 아이콘은 셸(기초팀) 변경이라 진민에게 요청. 알림이 없으면 자리를 비워 둔다. */}
    {alertError}
    {alerts.map((alert) => <LongCycleAlertCard key={alert.id} execution={alert} commands={commands} />)}
    {content((today) => <section aria-labelledby="today-heading" className="grid gap-4">
      <h2 id="today-heading" className="text-lg font-semibold">오늘</h2>
      <TodayExecutions executions={today.filter((execution) => !isOpenAlert(execution))} commands={commands} />
    </section>)}
    <PastExecutions source={source} />
  </div>;
}

// 홈 카드. 오늘 목록에서 가장 최근에 상태가 바뀐 건을 보여준다.
function RecentRunCard() {
  const { data, isError } = useTodayExecutions();
  const latest = data ? [...data].sort((a, b) => Date.parse(b.statusChangedAt) - Date.parse(a.statusChangedAt))[0] : undefined;
  const status = !data ? (isError ? '연결 안 됨' : '확인 중') : latest ? statusText(latest) : '기록 없음';
  const description = !data ? (isError ? '실행 상태를 불러오지 못했어요.' : '실행 상태를 불러오고 있어요.')
    : latest ? `${formatTime(latest.dueAt)} · ${latest.routineName}` : '오늘 예정된 실행이 없어요.';
  // 상태는 배지에 이미 있어 설명에 다시 쓰지 않는다. 그림은 가장 최근 건의 장소, 없으면 차.
  return <HomeCard title="최근 실행 상태" status={status} description={description} href="#/activity" actionLabel="실행과 알림 열기"
    art={latest ? executionArt(latest) : art.car} />;
}

export const interactionFeature: FeatureEntry = {
  id: 'interaction',
  path: '/activity',
  label: '실행',
  icon: ActivityIcon,
  Component: InteractionPage,
  homeCards: [{ id: 'recent-run', order: 30, Component: RecentRunCard }],
};
