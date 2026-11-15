import { useEffect, useRef, useState, type ReactNode } from 'react';
import { apiErrorDetails } from '@ruple/platform-client';
import {
  Art, AsyncContent, Button, Card, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle, EmptyState,
  HomeCard, HomeHero, Input, PageHeading, PlaceIcon, ProposalIcon, RoutineIcon, WeekdayDots, art, placeArt, useDeviceProfile, type FeatureEntry,
} from '@ruple/presentation';
import { proposalsKey, routinesKey, useAutomationSources, useCommandRunner, useProposals, useRoutines } from './data';
import {
  WEEKDAYS, basisLabel, dayLabels, formatDateTime, formatDays, formatRelativeDay, formatTarget, isCommuteProposal, isEditable, isPlace,
  nextGuidance, otherProposalTitle, pad2, placeKey, proposalRoutineName, routineName, routineRepeatLabel, scheduleTime, type CommuteProposal, type OtherProposal,
  type Place, type Proposal, type ProposalModification, type ProposalResponseKind, type ProposalResult, type Routine, type RoutineDraft,
} from './model';
import { clearNotice, useNotice } from './notice';
import { recentPlaces, savedPlaces } from './sample-data';
import { sampleTrip } from './sample-trip';

export { AutomationSourcesProvider, mockSources, useAutomationSources, type DataSourceMode } from './data';
export * from './model';
export type { AutomationSources, ProposalSource, RoutineSource } from './sources';

// 공통 모듈에 토스트가 없어 임시로 둔다. 위치는 interaction-ui의 토스트와 같게 창 위쪽(가로 창은 오른쪽 위)에 띄운다.
// 탭마다 위아래가 달라지지 않게 하고, 절반 폭 차량 창에서 바닥의 행동 버튼을 덮지 않게 한다. 🚧 공통 모듈로 올리는 것은 두 트랙 검토 후.
export function Toast() {
  const notice = useNotice();
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => clearNotice(notice.id), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return <div className="pointer-events-none fixed inset-x-4 top-[calc(var(--top-bar-height)+1rem)] z-30 flex justify-center landscape:top-4 landscape:right-4 landscape:left-auto landscape:justify-end">
    <p role="status" className="rounded-[var(--control-radius)] bg-primary px-4 py-3 text-sm text-primary-foreground shadow-lg">{notice.text}</p>
  </div>;
}

// 홈 대표 카드. 켜진 길안내 루틴 중 다음 예정이 가장 가까운 것(nextGuidance). 정비·장주기 알림은 이동이 아니라 올리지 않는다.
// 경로는 합성 자료(sample-trip)라 "시험 자료"로 표시한다. 🚧 실제 경로·거리·소요 시간은 경로 제공자가 정해진 뒤 조회로 바꾼다.
function NextTripHero() {
  const { data, isError } = useRoutines();
  if (!data) {
    return <HomeCard title="다음 이동" status={isError ? '연결 안 됨' : '확인 중'}
      description={isError ? '루틴을 불러오지 못했어요. 루틴 관리에서 다시 시도해 주세요.' : '루틴을 불러오고 있어요.'}
      href="#/routines" actionLabel="루틴 관리 열기" />;
  }
  const next = nextGuidance(data);
  if (!next?.nextRunAt) {
    const hasActive = data.some((routine) => routine.status === 'active');
    return <HomeCard title="다음 이동" status="예정 없음"
      description={hasActive ? '예정된 길안내가 없어요. 알림 루틴은 루틴 관리에서 볼 수 있어요.' : '켜진 루틴이 없어요. 추천 루틴을 승인하거나 직접 추가해 보세요.'}
      href="#/routines" actionLabel="루틴 관리 열기" />;
  }
  const at = new Date(next.nextRunAt);
  const days = WEEKDAYS.map((day) => next.schedule.type === 'weekly' && next.schedule.days.includes(day));
  return <HomeHero title="다음 이동" status="시험 자료" time={`${pad2(at.getHours())}:${pad2(at.getMinutes())}`}
    detail={`${formatRelativeDay(next.nextRunAt)} · ${next.name}`} days={days}
    route={sampleTrip.route} routeLabel="시험 자료 경로 지도" href="#/routines" actionLabel="루틴 관리 열기" />;
}

function ClockIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
  </svg>;
}

function TrashIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 7h16" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M6 7l1 13h10l1-13" /><path d="M9 7V4h6v3" />
  </svg>;
}

function PlusIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 5v14" /><path d="M5 12h14" />
  </svg>;
}

function PencilIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 20h4l10-10-4-4L4 16v4z" /><path d="M13 7l4 4" />
  </svg>;
}

// 공통 모듈에 스위치가 없어 임시로 둔다. 🚧 공통으로 올릴지 진민과 상의.
function Switch({ checked, label, large, onChange }: { checked: boolean; label: string; large?: boolean; onChange: (next: boolean) => void }) {
  const track = large ? 'h-10 w-[4.25rem]' : 'h-7 w-12';
  const knob = large ? 'size-8' : 'size-5';
  const slide = large ? 'translate-x-7' : 'translate-x-5';
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
    className={`relative shrink-0 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${track} ${checked ? 'bg-primary' : 'bg-muted-foreground/40'}`}>
    <span aria-hidden="true" className={`absolute top-1 left-1 rounded-full shadow transition-transform ${knob} ${checked ? `${slide} bg-primary-foreground` : 'bg-white'}`} />
  </button>;
}

const rowClass = 'grid grid-cols-[5rem_minmax(0,1fr)] gap-x-4 gap-y-2';
const labelClass = 'text-sm text-muted-foreground';
const timeValid = (time: string) => /^\d{2}:\d{2}$/.test(time);

const ROW = 44; // px. 작은 컨트롤 최소 높이와 같다.
export function formatClock(time: string): string {
  const [h, m] = time.split(':').map(Number);
  return `${h < 12 ? '오전' : '오후'} ${pad2(h % 12 === 0 ? 12 : h % 12)}:${pad2(m)}`;
}

// 세로로 굴려 고르는 한 칸. 가운데 띠에 걸린 항목이 선택값이다. 항목을 누르면 그 자리로 굴러간다.
function Wheel({ label, items, value, onChange }: { label: string; items: string[]; value: number; onChange: (index: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(undefined);
  useEffect(() => {
    const node = ref.current;
    if (node && typeof node.scrollTo === 'function') node.scrollTo({ top: value * ROW });
  }, [value]);
  const settle = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const node = ref.current;
      if (!node) return;
      const index = Math.min(items.length - 1, Math.max(0, Math.round(node.scrollTop / ROW)));
      if (index !== value) onChange(index);
    }, 80);
  };
  return <div ref={ref} role="listbox" aria-label={label} tabIndex={0} onScroll={settle}
    className="h-[calc(44px*5)] snap-y snap-mandatory overflow-y-auto py-[calc(44px*2)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
    {items.map((item, index) => <button key={item} type="button" role="option" aria-selected={index === value}
      className={`flex h-11 w-full snap-center items-center justify-center text-xl tabular-nums ${index === value ? 'font-semibold' : 'text-muted-foreground'}`}
      onClick={() => onChange(index)}>{item}</button>)}
  </div>;
}

const hourItems = Array.from({ length: 12 }, (_, i) => String(i + 1));
const minuteItems = Array.from({ length: 60 }, (_, i) => pad2(i));

// nested: 다른 팝업 위에 뜰 때 야간에서 한 단계 밝은 표면을 쓴다.
const nestedSurface = (nested?: boolean) => (nested ? 'data-[theme=dark]:bg-secondary' : 'data-[theme=dark]:bg-background');

export function TimeWheelDialog({ title, value, nested, onSubmit, onClose }: {
  title: string; value: string; nested?: boolean; onSubmit: (time: string) => void; onClose: () => void;
}) {
  const [h, m] = value.split(':').map(Number);
  const [meridiem, setMeridiem] = useState(h < 12 ? 0 : 1);
  const [hour, setHour] = useState((h % 12 === 0 ? 12 : h % 12) - 1);
  const [minute, setMinute] = useState(m);
  const result = `${pad2((hour + 1) % 12 + meridiem * 12)}:${pad2(minute)}`;
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className={`border-0 break-keep ${nestedSurface(nested)}`}>
      <DialogTitle>{title}</DialogTitle>
      <div className="relative grid grid-cols-[1fr_1fr_1fr] gap-2">
        <div aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-1/2 h-11 -translate-y-1/2 rounded-[var(--control-radius-sm)] bg-secondary ${nested ? '[[data-theme=dark]_&]:bg-secondary-hover' : ''}`} />
        <div className="relative grid grid-cols-subgrid col-span-3">
          <Wheel label="오전 오후" items={['오전', '오후']} value={meridiem} onChange={setMeridiem} />
          <Wheel label="시" items={hourItems} value={hour} onChange={setHour} />
          <Wheel label="분" items={minuteItems} value={minute} onChange={setMinute} />
        </div>
      </div>
      <DialogFooter className="items-center justify-between">
        <p role="status" className="text-sm text-muted-foreground tabular-nums">{formatClock(result)}</p>
        <div className="flex gap-3">
          <DialogClose asChild><Button variant="secondary" className={nested ? '[[data-theme=dark]_&]:bg-secondary-hover [[data-theme=dark]_&]:hover:bg-secondary-pressed' : ''}>취소</Button></DialogClose>
          <Button onClick={() => onSubmit(result)}>완료</Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

// 출발 예정 칸. 누르면 휠 팝업이 뜬다.
function TimeField({ id, value, nested, onChange, className = '', ...props }: {
  id: string; value: string; nested?: boolean; onChange: (value: string) => void; className?: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button id={id} type="button" {...props} onClick={() => setOpen(true)}
      className={`flex min-h-[var(--control-height)] w-full max-w-[10rem] items-center gap-3 rounded-[var(--control-radius)] border border-input bg-card px-4 py-2 text-left text-base ${className}`}>
      <ClockIcon className="size-5 shrink-0 text-muted-foreground" />
      <span className="tabular-nums">{formatClock(value)}</span>
    </button>
    {open && <TimeWheelDialog title="출발 예정" value={value} nested={nested} onSubmit={(time) => { onChange(time); setOpen(false); }} onClose={() => setOpen(false)} />}
  </>;
}

export type RespondToProposal = (proposal: Proposal, response: ProposalResponseKind, modification?: ProposalModification) => void;
const DEFAULT_DEPARTURE = '08:00';

// 트랙 A 제안 카드. 설명·근거 문장은 트랙 A가 준 것을 그대로 쓴다. confirm 모드(시각 없음)는 사용자가 시각을 정해야 승인할 수 있다.
export function ProposalCard({ proposal, onRespond }: { proposal: CommuteProposal; onRespond: RespondToProposal }) {
  const proposed = proposal.condition.departureLocalTime;
  const [time, setTime] = useState(proposed ?? DEFAULT_DEPARTURE);
  const [error, setError] = useState<string>();
  const needsTime = proposed === null;
  const changed = !needsTime && time !== proposed;
  const inputId = `${proposal.proposalId}-time`;
  const describedBy = error ? `${inputId}-error` : changed || needsTime ? `${inputId}-hint` : undefined;
  return <Card data-testid="proposal-card" role="group" aria-labelledby={`${proposal.proposalId}-title`}
    className="grid gap-6 border-0 bg-primary p-6 text-primary-foreground">
    <div className="grid gap-2">
      <h3 id={`${proposal.proposalId}-title`} className="text-2xl leading-snug font-semibold tracking-tight">{proposalRoutineName(proposal)}</h3>
      <p className="text-sm leading-relaxed opacity-80">{proposal.explanation.text}</p>
    </div>
    <form className="grid gap-6" noValidate onSubmit={(event) => {
      event.preventDefault();
      if (!timeValid(time)) { setError('시간을 다시 확인해 주세요.'); return; }
      setError(undefined);
      if (changed || needsTime) onRespond(proposal, 'approved_modified', { departureLocalTime: time });
      else onRespond(proposal, 'approved');
    }}>
      <dl className={`${rowClass} items-center gap-y-3`}>
        <dt className="text-sm opacity-70">반복</dt>
        <dd>{formatDays(proposal.condition.weekdays)}</dd>
        <dt className="text-sm opacity-70"><label htmlFor={inputId}>출발 예정</label></dt>
        <dd>
          <TimeField id={inputId} value={time} aria-invalid={Boolean(error) || undefined} aria-describedby={describedBy}
            className="border-transparent bg-primary-foreground text-foreground"
            onChange={(value) => { setTime(value); setError(undefined); }} />
        </dd>
        {error && <p id={`${inputId}-error`} role="alert" className="col-start-2 text-sm">{error}</p>}
        {!error && needsTime && <p id={`${inputId}-hint`} className="col-start-2 text-sm opacity-70">출발 시각을 정해 주세요.</p>}
        {!error && changed && <p id={`${inputId}-hint`} className="col-start-2 text-sm opacity-70">{proposed}에서 바꿨어요.</p>}
        <dt className="text-sm opacity-70">근거</dt>
        <dd>{basisLabel(proposal.basis)}</dd>
      </dl>
      <div className="grid grid-cols-2 gap-3">
        <Button variant="secondary" className="bg-primary-pressed text-primary-foreground hover:bg-primary-hover active:bg-primary-pressed" onClick={() => onRespond(proposal, 'rejected')}>거절</Button>
        <Button type="submit" variant="secondary">승인</Button>
      </div>
      <Button variant="ghost" size="sm" className="-mt-3 justify-self-center text-primary-foreground/80 hover:text-primary-foreground" onClick={() => onRespond(proposal, 'postponed')}>나중에 다시 볼게요</Button>
    </form>
  </Card>;
}

const defaultDraft = (): RoutineDraft => ({ name: '', place: savedPlaces[0], days: [1, 2, 3, 4, 5], time: '08:00' });

function SearchIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
  </svg>;
}

function CheckIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="m5 12 5 5L20 7" />
  </svg>;
}

// 목적지 목록·선택 칸의 그림. 루틴 카드와 같은 규칙(장소 종류 먼저, 없으면 이름)이라 고른 곳이 카드에서도 같은 그림으로 보인다.
const placePicture = (place: Place) => placeArt(place.category, place.name);

function PlaceList({ label, items, selected, onSelect }: {
  label: string; items: Place[]; selected: Place; onSelect: (place: Place) => void;
}) {
  if (items.length === 0) return null;
  return <div className="grid gap-1">
    <p className="text-xs text-muted-foreground">{label}</p>
    <ul className="divide-y">
      {items.map((item) => {
        const active = placeKey(item) === placeKey(selected);
        return <li key={placeKey(item)}>
          <button type="button" aria-pressed={active} onClick={() => onSelect(item)}
            className="flex min-h-[var(--control-height)] w-full items-center gap-3 py-2 text-left">
            <Art src={placePicture(item)} size="xs" />
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="font-medium">{item.name}</span>
              <span className="text-sm text-muted-foreground">{item.address}</span>
            </span>
            {active && <CheckIcon className="size-5 shrink-0" />}
          </button>
        </li>;
      })}
    </ul>
  </div>;
}

// 키보드가 올라오면 보이는 영역이 줄어든다. 그 영역의 가운데와 높이를 돌려준다. 키보드가 없으면 undefined.
function useVisibleArea() {
  const [area, setArea] = useState<{ center: number; height: number }>();
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const shrunk = viewport.height < window.innerHeight - 80;
      setArea(shrunk ? { center: viewport.offsetTop + viewport.height / 2, height: viewport.height } : undefined);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => { viewport.removeEventListener('resize', update); viewport.removeEventListener('scroll', update); };
  }, []);
  return area;
}

// 🚧 폰용 장소 검색 API가 없다. 검색은 즐겨찾기·최근 목적지 안에서만 거른다. 목록은 아직 샘플이다.
function PlacePicker({ selected, onSelect, onClose }: { selected: Place; onSelect: (place: Place) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  // 고른 항목에 체크가 잠깐 보인 뒤 닫힌다.
  const [chosen, setChosen] = useState<Place>();
  const closeTimer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  const pick = (place: Place) => {
    setChosen(place);
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => onSelect(place), 250);
  };
  const current = chosen ?? selected;
  const area = useVisibleArea();
  const term = query.trim();
  const match = (place: Place) => !term || place.name.includes(term) || place.address.includes(term);
  const saved = savedPlaces.filter(match);
  const recent = recentPlaces.filter(match);
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    {/* 기본은 가운데. 키보드가 올라오면 보이는 영역의 가운데로 옮기고 목록 높이를 줄인다. 🚧 실제 폰 확인 전. */}
    <DialogContent className="border-0 break-keep data-[theme=dark]:bg-secondary"
      style={area ? { top: area.center, maxHeight: area.height - 32 } : undefined}>
      <DialogTitle>목적지 선택</DialogTitle>
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="장소 검색" placeholder="장소명 또는 주소" value={query} className="pl-12" autoFocus onChange={(event) => setQuery(event.target.value)} />
      </div>
      <div className="grid h-[min(24rem,calc(100dvh-16rem))] content-start gap-4 overflow-y-auto"
        style={area ? { height: Math.max(96, Math.min(384, area.height - 256)) } : undefined}>
        <PlaceList label="즐겨찾기" items={saved} selected={current} onSelect={pick} />
        <PlaceList label="최근 목적지" items={recent} selected={current} onSelect={pick} />
        {saved.length + recent.length === 0 && <EmptyState title="일치하는 장소가 없어요" description="즐겨찾기와 최근 목적지에서 선택할 수 있어요." />}
      </div>
    </DialogContent>
  </Dialog>;
}

// 추가·수정이 같이 쓰는 폼. 이름을 비우면 "{장소}까지 길안내"로 채운다.
export function RoutineFormDialog({ title, submitLabel, initial, onClose, onSubmit }: {
  title: string; submitLabel: string; initial?: RoutineDraft; onClose: () => void; onSubmit: (draft: RoutineDraft) => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [place, setPlace] = useState(initial?.place ?? defaultDraft().place);
  const [days, setDays] = useState(initial?.days ?? defaultDraft().days);
  const [time, setTime] = useState(initial?.time ?? defaultDraft().time);
  const [error, setError] = useState<string>();
  const [picking, setPicking] = useState(false);
  const toggleDay = (day: number) => {
    setDays((current) => (current.includes(day) ? current.filter((d) => d !== day) : [...current, day].sort((a, b) => a - b)));
    setError(undefined);
  };
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="border-0 break-keep data-[theme=dark]:bg-background">
      <DialogTitle>{title}</DialogTitle>
      <form className="grid gap-6" noValidate onSubmit={(event) => {
        event.preventDefault();
        if (days.length === 0) { setError('요일을 하나 이상 골라 주세요.'); return; }
        if (!timeValid(time)) { setError('시간을 다시 확인해 주세요.'); return; }
        onSubmit({ name: name.trim() || routineName(place), place, days, time });
      }}>
        <div className="grid gap-2">
          <label htmlFor="routine-form-name" className={labelClass}>이름</label>
          <Input id="routine-form-name" value={name} maxLength={40} placeholder={routineName(place)} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="grid gap-2">
          <span id="routine-form-place-label" className={labelClass}>목적지</span>
          <button type="button" aria-labelledby="routine-form-place-label routine-form-place-value" onClick={() => setPicking(true)}
            className="flex min-h-[var(--control-height)] w-full items-center gap-3 rounded-[var(--control-radius)] border border-input bg-card px-4 py-2 text-left">
            <Art src={placePicture(place)} size="xs" />
            <span id="routine-form-place-value" className="grid min-w-0 flex-1 gap-0.5">
              <span>{place.name}</span>
              <span className="text-sm text-muted-foreground">{place.address}</span>
            </span>
          </button>
        </div>
        <fieldset className="grid gap-2">
          <legend className={labelClass}>반복</legend>
          <div className="grid grid-cols-7 gap-1">
            {WEEKDAYS.map((day) => <Button key={day} size="sm" variant={days.includes(day) ? 'primary' : 'secondary'}
              aria-pressed={days.includes(day)} className="min-w-0 px-0" onClick={() => toggleDay(day)}>{dayLabels[day]}</Button>)}
          </div>
        </fieldset>
        <div className="grid gap-2">
          <label htmlFor="routine-form-time" className={labelClass}>출발 예정</label>
          <TimeField id="routine-form-time" value={time} nested aria-invalid={Boolean(error) || undefined} onChange={(value) => { setTime(value); setError(undefined); }} />
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <DialogClose asChild><Button variant="secondary">취소</Button></DialogClose>
          <Button type="submit">{submitLabel}</Button>
        </DialogFooter>
      </form>
      {picking && <PlacePicker selected={place} onSelect={(next) => { setPlace(next); setPicking(false); }} onClose={() => setPicking(false)} />}
    </DialogContent>
  </Dialog>;
}

export interface RoutineCommands {
  create: (draft: RoutineDraft) => void;
  edit: (routine: Routine, draft: RoutineDraft) => void;
  skipNext: (routine: Routine) => void;
  toggle: (routine: Routine) => void;
  remove: (routine: Routine) => void;
}

function useRoutineCommands(): RoutineCommands {
  const { routines } = useAutomationSources();
  const run = useCommandRunner([routinesKey]);
  return {
    create: (draft) => { void run(() => routines.create(draft), (created) => `${created.name} 루틴을 추가했어요.`); },
    edit: (routine, draft) => { void run(() => routines.update(routine.id, routine.version, draft), () => '루틴을 수정했어요.'); },
    skipNext: (routine) => { void run(() => routines.skipNext(routine.id), (next) => `${next.name} 다음 실행을 한 번 건너뛰어요.`); },
    toggle: (routine) => {
      const active = routine.status !== 'active';
      void run(() => routines.toggle(routine.id, routine.version, active), (next) => (next.status === 'active' ? `${next.name} 루틴을 켰어요.` : `${next.name} 루틴을 껐어요.`));
    },
    remove: (routine) => { void run(() => routines.remove(routine.id, routine.version), () => '루틴을 삭제했어요.'); },
  };
}

const draftOf = (routine: Routine): RoutineDraft | undefined => (isEditable(routine) && isPlace(routine.target) && routine.schedule.type === 'weekly'
  ? { name: routine.name, place: routine.target, days: routine.schedule.days, time: routine.schedule.time } : undefined);

// 카드 앞의 그림. 장소 종류(집·회사)를 먼저 보고, 종류가 없으면 장소 이름과 루틴 이름(세차·마트 등)에서 고른다.
// 상태형은 차량 정비, 이름으로 못 고른 알림은 달력, 길안내는 일반 장소 그림이다.
function routineArt(routine: Routine): string {
  if (!isPlace(routine.target)) return art.maintenance;
  return placeArt(routine.target.category, `${routine.target.name} ${routine.name}`, routine.action.type === 'notify' ? art.calendar : art.place);
}

// 다음 실행 알약. 오늘·내일·날짜 가운데 하나만 보이고, 꺼짐·예정 없음은 흐리게 둔다. 읽어 주는 이름에는 날짜와 시각을 다 싣는다.
function NextRunPill({ routine, large }: { routine: Routine; large?: boolean }) {
  const size = large ? 'gap-2 px-4 py-1.5 text-xl' : 'gap-1.5 px-2.5 py-1 text-sm';
  const icon = large ? 'size-5' : 'size-4';
  if (routine.status !== 'active' || !routine.nextRunAt) {
    return <span className={`inline-flex shrink-0 items-center rounded-full bg-muted font-medium text-muted-foreground ${size}`}>
      {routine.status === 'active' ? '예정 없음' : '꺼짐'}
    </span>;
  }
  const day = formatRelativeDay(routine.nextRunAt);
  const soon = day === '오늘' || day === '내일';
  return <span className={`inline-flex shrink-0 items-center rounded-full font-semibold ${size} ${soon ? 'bg-primary text-primary-foreground' : 'bg-primary/10 text-primary'}`}>
    <ClockIcon className={icon} /><span className="sr-only">다음 실행 {formatDateTime(routine.nextRunAt)}</span><span aria-hidden="true">{day}</span>
  </span>;
}

// 이름에 목적지가 이미 들어 있으면(기본 이름 "헬스장까지 길안내") 다시 쓰지 않는다. 이름을 바꾼 루틴("퇴근")만 목적지를 작게 붙인다.
function targetHint(routine: Routine): string | null {
  const label = formatTarget(routine.target);
  const words = isPlace(routine.target) ? [routine.target.name, label] : [label];
  return words.some((word) => word.trim() && routine.name.includes(word.trim())) ? null : label;
}

// 반복은 요일 칩으로 보인다. 주간 반복이 아닌 정비·방문 주기는 짧은 말로 둔다.
function RepeatMark({ routine, size }: { routine: Routine; size?: 'sm' | 'md' }) {
  if (routine.schedule.type === 'weekly') return <WeekdayDots days={routine.schedule.days} size={size} />;
  return <span className={`text-muted-foreground ${size === 'sm' ? 'text-sm' : 'text-lg'}`}>{routineRepeatLabel(routine)}</span>;
}

export function RoutineRow({ routine, commands }: { routine: Routine; commands: RoutineCommands }) {
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const active = routine.status === 'active';
  const draft = draftOf(routine);
  const time = scheduleTime(routine.schedule);
  const hint = targetHint(routine);
  const iconButton = '-my-2 shrink-0 px-3';
  // 알람 앱처럼 그림·큰 시각·이름을 먼저 읽히게 하고, 라벨 행(목적지·반복·다음 실행)은 두지 않는다. 목적지 주소는 수정 화면에서 본다.
  // 카드 열을 minmax(0,1fr)로 묶어 320px 폰에서도 아랫줄 버튼이 카드 밖으로 나가지 않고 다음 줄로 내려가게 한다.
  return <li data-testid="routine-card" data-status={routine.status}><Card className="grid grid-cols-[minmax(0,1fr)] gap-3 border-0 p-5">
    <div className="flex items-center gap-4">
      <div className={active ? '' : 'opacity-50 grayscale'}><Art src={routineArt(routine)} size="sm" /></div>
      <div className="grid min-w-0 flex-1">
        <p className={`text-3xl leading-tight font-bold tracking-tight tabular-nums ${active ? '' : 'text-muted-foreground'}`}>{time ?? routineRepeatLabel(routine)}</p>
        <h3 className={`truncate text-base font-medium ${active ? '' : 'text-muted-foreground'}`}>{routine.name}</h3>
        {hint && <p className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground"><PlaceIcon aria-hidden="true" className="size-3.5 shrink-0" /><span className="truncate">{hint}</span></p>}
      </div>
      <Switch checked={active} label={`${routine.name} 켜기`} onChange={() => commands.toggle(routine)} />
    </div>
    {time && <RepeatMark routine={routine} size="sm" />}
    <div className="flex flex-wrap items-center gap-x-2 gap-y-2 border-t border-border/60 pt-3">
      <NextRunPill routine={routine} />
      <div className="ml-auto flex shrink-0 items-center">
        {active && routine.nextRunAt && <Button variant="ghost" size="sm" className="-my-2 shrink-0 px-3 text-sm font-medium text-muted-foreground" onClick={() => commands.skipNext(routine)}>건너뛰기</Button>}
        {/* 🚧 상태형·주기형 루틴의 수정 화면은 범위 밖. 주간 반복 이동형만 고칠 수 있다. */}
        {draft && <Button variant="ghost" size="sm" aria-label="수정" className={`${iconButton} text-muted-foreground`} onClick={() => setEditing(true)}>
          <PencilIcon className="size-5" />
        </Button>}
        <Button variant="ghost" size="sm" aria-label="삭제" className={`${iconButton} -mr-3 text-destructive hover:text-destructive`} onClick={() => setConfirming(true)}>
          <TrashIcon className="size-5" />
        </Button>
      </div>
    </div>
    {editing && draft && <RoutineFormDialog title="루틴 수정" submitLabel="저장" initial={draft}
      onClose={() => setEditing(false)} onSubmit={(next) => { commands.edit(routine, next); setEditing(false); }} />}
    {confirming && <Dialog open onOpenChange={setConfirming}>
      <DialogContent className="border-0 break-keep data-[theme=dark]:bg-background">
        <DialogTitle>루틴을 삭제할까요?</DialogTitle>
        <DialogDescription>예정된 실행도 함께 취소돼요. 이미 시작된 길안내는 차량에서 끝내야 해요.</DialogDescription>
        <DialogFooter>
          <DialogClose asChild><Button variant="secondary">취소</Button></DialogClose>
          <DialogClose asChild><Button variant="destructive" onClick={() => commands.remove(routine)}>삭제</Button></DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </Card></li>;
}

// 차량에서는 시간 휠·장소 검색을 쓰지 않는다. 제안된 시간 그대로 승인하거나 거절만 한다. 시각이 없는 제안은 폰에서 정한다.
function CarProposalCard({ proposal, onRespond }: { proposal: CommuteProposal; onRespond: RespondToProposal }) {
  const time = proposal.condition.departureLocalTime;
  const danger = 'bg-primary-pressed text-primary-foreground hover:bg-primary-hover active:bg-primary-pressed';
  return <Card data-testid="proposal-card" role="group" aria-labelledby={`${proposal.proposalId}-title`}
    className="grid gap-10 border-0 bg-primary p-10 text-primary-foreground">
    <div className="grid gap-3">
      <h2 id={`${proposal.proposalId}-title`} className="text-4xl leading-tight font-semibold tracking-tight">{proposalRoutineName(proposal)}</h2>
      <p className="text-xl opacity-80">{proposal.explanation.text}</p>
    </div>
    <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-6 gap-y-3 text-xl">
      <dt className="opacity-70">반복</dt><dd>{formatDays(proposal.condition.weekdays)}</dd>
      <dt className="opacity-70">출발 예정</dt><dd>{time ? formatClock(time) : '정하지 않음'}</dd>
    </dl>
    <div className="grid gap-4">
      <div className="grid max-w-2xl grid-cols-2 gap-6">
        <Button size="lg" variant="secondary" className={danger} onClick={() => onRespond(proposal, 'rejected')}>거절</Button>
        {time
          ? <Button size="lg" variant="secondary" onClick={() => onRespond(proposal, 'approved')}>승인</Button>
          : <Button size="lg" variant="secondary" className={danger} onClick={() => onRespond(proposal, 'postponed')}>나중에</Button>}
      </div>
      <p className="text-lg opacity-70">{time ? '시간을 바꾸려면 휴대폰에서 승인해 주세요.' : '출발 시각은 휴대폰에서 정해 주세요.'}</p>
    </div>
  </Card>;
}

// 차량에서는 켜기·끄기와 건너뛰기만. 이름·목적지·시간 수정과 추가·삭제는 폰에서.
function CarRoutineRow({ routine, commands }: { routine: Routine; commands: RoutineCommands }) {
  const active = routine.status === 'active';
  const time = scheduleTime(routine.schedule);
  // 운전 중 한눈에: 스위치·그림·큰 시각·다음 실행 알약만. 반복 요일과 주소는 폰 화면에서 본다.
  // 절반 폭 창(분할 1:1)에서는 "건너뛰기"를 아랫줄 전체 폭으로 내린다. 한 줄에 두면 버튼이 날짜 알약을 덮고 이름이 두 글자로 잘린다.
  return <li data-testid="routine-card" data-status={routine.status}>
    <Card className="flex flex-wrap items-center gap-x-6 gap-y-4 border-0 p-6">
      <Switch large checked={active} label={`${routine.name} 켜기`} onChange={() => commands.toggle(routine)} />
      <div className={active ? '' : 'opacity-50 grayscale'}><Art src={routineArt(routine)} /></div>
      <div className="grid min-w-0 flex-1 basis-48 gap-1">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className={`text-4xl leading-tight font-bold tracking-tight tabular-nums ${active ? '' : 'text-muted-foreground'}`}>{time ?? routineRepeatLabel(routine)}</span>
          <NextRunPill routine={routine} large />
        </div>
        <h3 className={`truncate text-2xl font-medium ${active ? '' : 'text-muted-foreground'}`}>{routine.name}</h3>
      </div>
      {active && routine.nextRunAt && <Button size="lg" variant="secondary" className="w-full shrink-0 sm:w-auto" onClick={() => commands.skipNext(routine)}>건너뛰기</Button>}
    </Card>
  </li>;
}

// 장주기·정비 제안 카드는 트랙 A(M2) 화면이 맡는다. 트랙 B 단독 실행용 임시 탭에서는 목록이 깨지지 않게 설명만 보여준다.
function OtherProposalCard({ proposal }: { proposal: OtherProposal }) {
  const car = useDeviceProfile() === 'car';
  return <Card data-testid="proposal-card" data-kind={proposal.routineKind} role="group" aria-labelledby={`${proposal.proposalId}-title`}
    className={car ? 'grid gap-4 border-0 p-10' : 'grid gap-3 p-6'}>
    <h3 id={`${proposal.proposalId}-title`} className={car ? 'text-3xl font-semibold tracking-tight' : 'text-xl font-semibold tracking-tight'}>{otherProposalTitle(proposal)}</h3>
    <p className={car ? 'text-xl text-muted-foreground' : 'text-sm leading-relaxed text-muted-foreground'}>{proposal.explanation.text}</p>
    <p className={car ? 'text-lg text-muted-foreground' : 'text-sm text-muted-foreground'}>이 종류의 추천은 아직 여기서 응답할 수 없어요.</p>
  </Card>;
}

function approvalNotice(proposal: Proposal, result: ProposalResult): string {
  if (result.response === 'rejected') return '추천을 거절했어요.';
  if (result.response === 'postponed') return '다음에 다시 보여 드릴게요.';
  if (!isCommuteProposal(proposal)) return '승인했어요.';
  const name = proposalRoutineName(proposal);
  const time = result.modification?.departureLocalTime ?? proposal.condition.departureLocalTime ?? '';
  switch (result.approval?.state) {
    case 'succeeded': return `${name} 루틴을 ${time} 출발로 저장했어요.`;
    case 'pending': return `승인했어요. ${name} 루틴 등록을 기다리고 있어요.`;
    default: return '승인은 저장됐지만 루틴 등록을 확인하지 못했어요. 루틴 관리에서 확인해 주세요.';
  }
}

// 🚧 등록 위치 미정: 트랙 A의 "근거와 제안" 자리에 둘지, 트랙 B 메뉴로 둘지 진민 확인 대기.
export function ProposalPage() {
  const device = useDeviceProfile();
  const { proposals } = useAutomationSources();
  const query = useProposals();
  const run = useCommandRunner([proposalsKey, routinesKey]);
  // "나중에"는 후보 상태를 바꾸지 않아 다시 읽으면 돌아온다. 이번 화면에서는 숨긴다.
  const [hidden, setHidden] = useState<string[]>([]);
  const respond: RespondToProposal = (proposal, response, modification) => {
    void run(() => proposals.respond(proposal, response, modification), (result) => approvalNotice(proposal, result))
      .then((result) => { if (result?.response === 'postponed') setHidden((ids) => [...ids, proposal.proposalId]); });
  };
  const visible = query.data?.filter((proposal) => !hidden.includes(proposal.proposalId));
  const failure = apiErrorDetails(query.error);
  const list = <AsyncContent data={visible} isPending={query.isPending} isError={query.isError} fetchStatus={query.fetchStatus}
    isEmpty={(items) => items.length === 0} errorMessage={failure.message} requestId={failure.requestId} onRetry={() => void query.refetch()}
    emptyTitle="지금은 추천할 루틴이 없어요" emptyDescription="이동 기록이 쌓이면 나에게 맞는 루틴을 추천해 드릴게요.">
    {(items) => items.map((proposal) => {
      if (!isCommuteProposal(proposal)) return <OtherProposalCard key={proposal.proposalId} proposal={proposal} />;
      return device === 'car'
        ? <CarProposalCard key={proposal.proposalId} proposal={proposal} onRespond={respond} />
        : <ProposalCard key={proposal.proposalId} proposal={proposal} onRespond={respond} />;
    })}
  </AsyncContent>;
  if (device === 'car') return <div className="grid gap-8 break-keep"><Toast />{list}</div>;
  // 제목·설명·간격은 트랙 A의 "추천 루틴" 화면과 같게 둔다. 트랙 A 화면이 붙으면 이 탭은 빠진다.
  return <div className="grid gap-8 break-keep">
    <PageHeading title="추천 루틴" />
    <Toast />
    {list}
  </div>;
}

export function AutomationPage() {
  const device = useDeviceProfile();
  const query = useRoutines();
  const commands = useRoutineCommands();
  const [adding, setAdding] = useState(false);
  const failure = apiErrorDetails(query.error);
  const list = (render: (routines: Routine[]) => ReactNode, emptyDescription: string) => <AsyncContent data={query.data}
    isPending={query.isPending} isError={query.isError} fetchStatus={query.fetchStatus} isEmpty={(items) => items.length === 0}
    errorMessage={failure.message} requestId={failure.requestId} onRetry={() => void query.refetch()}
    emptyTitle="루틴이 없어요" emptyDescription={emptyDescription}>{render}</AsyncContent>;
  if (device === 'car') {
    return <div className="grid gap-8 break-keep">
      <Toast />
      {list((routines) => <ul className="grid gap-4">
        {routines.map((routine) => <CarRoutineRow key={routine.id} routine={routine} commands={commands} />)}
      </ul>, '휴대폰에서 추천 루틴을 승인하거나 직접 추가할 수 있어요.')}
    </div>;
  }
  // 제목·소제목 크기와 간격은 트랙 A 화면(추천 루틴)과 같게 둔다. 제목 아래 설명 줄은 두지 않는다(글을 줄여 그림이 먼저 읽히게).
  return <div className="grid gap-8 break-keep">
    <PageHeading title="루틴 관리" />
    <Toast />
    <section aria-labelledby="routines-heading" className="grid gap-4">
      <div className="flex items-center justify-between gap-4">
        <h2 id="routines-heading" className="text-lg font-semibold">내 루틴</h2>
        <Button variant="ghost" size="sm" aria-label="루틴 추가" className="-my-2 -mr-3 px-3 text-muted-foreground" onClick={() => setAdding(true)}>
          <PlusIcon className="size-5" />
        </Button>
      </div>
      {/* 열을 minmax(0,1fr)로 묶어 카드 한 장의 내용 폭이 목록 전체를 화면 밖으로 밀지 않게 한다. */}
      {list((routines) => <ul className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {routines.map((routine) => <RoutineRow key={routine.id} routine={routine} commands={commands} />)}
      </ul>, '추천 루틴을 승인하거나 직접 추가해 보세요.')}
    </section>
    {adding && <RoutineFormDialog title="루틴 추가" submitLabel="추가" onClose={() => setAdding(false)}
      onSubmit={(draft) => { commands.create(draft); setAdding(false); }} />}
  </div>;
}

// 트랙 A의 "근거와 제안" 자리를 트랙 B 단독 실행에서만 대신한다. 메뉴 이름·아이콘은 트랙 A 등록과 같게 둔다.
export const proposalFeature: FeatureEntry = {
  id: 'proposals',
  path: '/proposals',
  label: '추천',
  icon: ProposalIcon,
  Component: ProposalPage,
};

export const automationFeature: FeatureEntry = {
  id: 'automation',
  path: '/routines',
  label: '루틴',
  icon: RoutineIcon,
  Component: AutomationPage,
  homeCards: [{ id: 'next-trip', order: 10, hero: true, Component: NextTripHero }],
};
