import { useEffect, useRef, useState } from 'react';
import {
  Button, Card, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle, EmptyState,
  HomeCard, HomeHero, Input, PageHeading, ProposalIcon, RoutineIcon, useDeviceProfile, type FeatureEntry,
} from '@ruple/presentation';
import {
  dayLabels, formatDateTime, formatPlace, formatSchedule, recentPlaces, routineName, savedPlaces,
  type Routine, type RoutineProposal, type SamplePlace, type SampleSchedule,
} from './sample-data';
import { mockActions, useMockStore, type RoutineInput } from './store';
import { sampleTrip } from './sample-trip';

// 공통 모듈에 토스트가 없어 임시로 둔다. 🚧 공통으로 올릴지 진민과 상의.
export function Toast() {
  const { notice } = useMockStore();
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => mockActions.clearNotice(notice.id), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return <div className="pointer-events-none fixed inset-x-4 bottom-[calc(var(--nav-item-height)+2rem)] z-30 flex justify-center landscape:bottom-6 landscape:left-[calc(var(--rail-width)+1rem)]">
    <p role="status" className="rounded-[var(--control-radius)] bg-primary px-4 py-3 text-sm text-primary-foreground shadow-lg">{notice.text}</p>
  </div>;
}

// 홈 대표 카드. 목업 store에서 가장 가까운 예정 루틴을 읽는다. 경로는 합성 자료(sample-trip)라 "시험 자료"로 표시한다.
// 🚧 실제 경로·거리·소요 시간은 루틴 계약과 경로 제공자가 정해진 뒤 조회로 바꾼다.
function NextTripHero() {
  const { routines } = useMockStore();
  const next = routines.filter((routine) => routine.status === 'active')
    .sort((a, b) => new Date(a.nextRunAt).getTime() - new Date(b.nextRunAt).getTime())[0];
  if (!next) {
    return <HomeCard title="다음 이동" status="예정 없음" description="켜진 루틴이 없어요. 제안을 승인하거나 직접 추가해보세요."
      href="#/routines" actionLabel="루틴 관리 열기" />;
  }
  const at = new Date(next.nextRunAt);
  // HomeHero의 요일 표시는 월요일부터, 목업 일정은 일요일(0)부터 센다.
  const days = [1, 2, 3, 4, 5, 6, 0].map((day) => next.schedule.days.includes(day));
  return <HomeHero title="다음 이동" status="시험 자료" time={`${pad2(at.getHours())}:${pad2(at.getMinutes())}`}
    detail={`${formatDateTime(next.nextRunAt)} · ${next.name}`} days={days}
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

const repeatLabel = (schedule: SampleSchedule) => formatSchedule(schedule).replace(/ .*$/, '');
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
const pad2 = (n: number) => String(n).padStart(2, '0');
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

export function ProposalCard({ proposal, onApprove, onReject }: {
  proposal: RoutineProposal; onApprove: (proposal: RoutineProposal, time: string) => void; onReject: (id: string) => void;
}) {
  const [time, setTime] = useState(proposal.schedule.time);
  const [error, setError] = useState<string>();
  const changed = time !== proposal.schedule.time;
  const inputId = `${proposal.id}-time`;
  return <Card data-testid="proposal-card" role="group" aria-labelledby={`${proposal.id}-title`}
    className="grid gap-6 border-0 bg-primary p-6 text-primary-foreground">
    <div className="grid gap-2">
      <h3 id={`${proposal.id}-title`} className="text-2xl leading-snug font-semibold tracking-tight">{routineName(proposal.place)}</h3>
      <p className="text-sm leading-relaxed opacity-80">최근 평일 아침 이동 기록을 바탕으로 제안해요.</p>
    </div>
    <form className="grid gap-6" noValidate onSubmit={(event) => {
      event.preventDefault();
      if (!timeValid(time)) { setError('시간을 다시 확인해주세요.'); return; }
      setError(undefined);
      onApprove(proposal, time);
    }}>
      <dl className={`${rowClass} items-center gap-y-3`}>
        <dt className="text-sm opacity-70">반복</dt>
        <dd>{repeatLabel(proposal.schedule)}</dd>
        <dt className="text-sm opacity-70"><label htmlFor={inputId}>출발 예정</label></dt>
        <dd>
          <TimeField id={inputId} value={time} aria-invalid={Boolean(error) || undefined}
            aria-describedby={error ? `${inputId}-error` : changed ? `${inputId}-hint` : undefined}
            className="border-transparent bg-primary-foreground text-foreground"
            onChange={(value) => { setTime(value); setError(undefined); }} />
        </dd>
        {error && <p id={`${inputId}-error`} role="alert" className="col-start-2 text-sm">{error}</p>}
        {!error && changed && <p id={`${inputId}-hint`} className="col-start-2 text-sm opacity-70">{proposal.schedule.time}에서 바꿨어요.</p>}
        {/* 🚧 근거 표시 여부는 찬호(트랙 A) 결정. 결정 전까지 유지. */}
        <dt className="text-sm opacity-70">근거</dt>
        <dd>최근 {proposal.evidence.observedWeeks}주, 평일 {proposal.evidence.observedCount}회 이동</dd>
      </dl>
      <div className="grid grid-cols-2 gap-3">
        <Button variant="secondary" className="bg-primary-pressed text-primary-foreground hover:bg-primary-hover active:bg-primary-pressed" onClick={() => onReject(proposal.id)}>거절</Button>
        <Button type="submit" variant="secondary">승인</Button>
      </div>
    </form>
  </Card>;
}

const defaultInput = (): RoutineInput => ({ name: '', place: savedPlaces[0], schedule: { days: [1, 2, 3, 4, 5], time: '08:00' } });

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

function PlaceList({ label, items, selected, onSelect }: {
  label: string; items: SamplePlace[]; selected: SamplePlace; onSelect: (place: SamplePlace) => void;
}) {
  if (items.length === 0) return null;
  return <div className="grid gap-1">
    <p className="text-xs text-muted-foreground">{label}</p>
    <ul className="divide-y">
      {items.map((item) => {
        const active = item.poiId === selected.poiId;
        return <li key={item.poiId}>
          <button type="button" aria-pressed={active} onClick={() => onSelect(item)}
            className="flex min-h-[var(--control-height)] w-full items-center justify-between gap-3 py-2 text-left">
            <span className="grid gap-0.5">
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

// 🚧 폰용 장소 검색 API가 없다. 검색은 즐겨찾기·최근 목적지 안에서만 거른다.
function PlacePicker({ selected, onSelect, onClose }: { selected: SamplePlace; onSelect: (place: SamplePlace) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  // 고른 항목에 체크가 잠깐 보인 뒤 닫힌다.
  const [chosen, setChosen] = useState<SamplePlace>();
  const closeTimer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  const pick = (place: SamplePlace) => {
    setChosen(place);
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => onSelect(place), 250);
  };
  const current = chosen ?? selected;
  const area = useVisibleArea();
  const term = query.trim();
  const match = (place: SamplePlace) => !term || place.name.includes(term) || place.address.includes(term);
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
  title: string; submitLabel: string; initial?: RoutineInput; onClose: () => void; onSubmit: (input: RoutineInput) => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [place, setPlace] = useState(initial?.place ?? defaultInput().place);
  const [days, setDays] = useState(initial?.schedule.days ?? defaultInput().schedule.days);
  const [time, setTime] = useState(initial?.schedule.time ?? defaultInput().schedule.time);
  const [error, setError] = useState<string>();
  const [picking, setPicking] = useState(false);
  const toggleDay = (day: number) => setDays((current) => (current.includes(day) ? current.filter((d) => d !== day) : [...current, day].sort()));
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="border-0 break-keep data-[theme=dark]:bg-background">
      <DialogTitle>{title}</DialogTitle>
      <form className="grid gap-6" noValidate onSubmit={(event) => {
        event.preventDefault();
        if (days.length === 0) { setError('요일을 하나 이상 골라주세요.'); return; }
        if (!timeValid(time)) { setError('시간을 다시 확인해주세요.'); return; }
        onSubmit({ name: name.trim() || routineName(place), place, schedule: { days, time } });
      }}>
        <div className="grid gap-2">
          <label htmlFor="routine-form-name" className={labelClass}>이름</label>
          <Input id="routine-form-name" value={name} maxLength={40} placeholder={routineName(place)} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="grid gap-2">
          <span id="routine-form-place-label" className={labelClass}>목적지</span>
          <button type="button" aria-labelledby="routine-form-place-label routine-form-place-value" onClick={() => setPicking(true)}
            className="flex min-h-[var(--control-height)] w-full items-center gap-3 rounded-[var(--control-radius)] border border-input bg-card px-4 py-2 text-left">
            <SearchIcon className="size-5 shrink-0 text-muted-foreground" />
            <span id="routine-form-place-value" className="grid gap-0.5">
              <span>{place.name}</span>
              <span className="text-sm text-muted-foreground">{place.address}</span>
            </span>
          </button>
        </div>
        <fieldset className="grid gap-2">
          <legend className={labelClass}>반복</legend>
          <div className="grid grid-cols-7 gap-1">
            {dayLabels.map((label, day) => <Button key={label} size="sm" variant={days.includes(day) ? 'primary' : 'secondary'}
              aria-pressed={days.includes(day)} className="min-w-0 px-0" onClick={() => toggleDay(day)}>{label}</Button>)}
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

export function RoutineRow({ routine, onEdit, onSkip, onToggle, onDelete }: {
  routine: Routine; onEdit: (id: string, input: RoutineInput) => void; onSkip: (id: string) => void;
  onToggle: (id: string) => void; onDelete: (id: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const active = routine.status === 'active';
  const iconButton = '-my-2 shrink-0 px-3';
  return <li data-testid="routine-card" data-status={routine.status}><Card className="grid gap-4 border-0 p-6">
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-3">
        <Switch checked={active} label={`${routine.name} 켜기`} onChange={() => onToggle(routine.id)} />
        <h3 className={`truncate text-xl font-semibold ${active ? '' : 'text-muted-foreground'}`}>{routine.name}</h3>
      </div>
      <div className="flex shrink-0 items-center">
        <Button variant="ghost" size="sm" aria-label="수정" className={`${iconButton} text-muted-foreground`} onClick={() => setEditing(true)}>
          <PencilIcon className="size-5" />
        </Button>
        <Button variant="ghost" size="sm" aria-label="삭제" className={`${iconButton} -mr-3 text-destructive hover:text-destructive`} onClick={() => setConfirming(true)}>
          <TrashIcon className="size-5" />
        </Button>
      </div>
    </div>
    <dl className={`${rowClass} items-center`}>
      <dt className={labelClass}>목적지</dt><dd>{formatPlace(routine.place)}</dd>
      <dt className={labelClass}>반복</dt><dd>{repeatLabel(routine.schedule)}</dd>
      <dt className={labelClass}>출발 예정</dt><dd>{routine.schedule.time}</dd>
      <dt className={labelClass}>다음 실행</dt>
      {active
        ? <dd className="flex items-center justify-between gap-2">
          <span className="whitespace-nowrap">{formatDateTime(routine.nextRunAt)}</span>
          <Button variant="ghost" size="sm" className="-my-2 -mr-2 min-h-0 shrink-0 px-2 py-1 text-xs font-medium text-muted-foreground" onClick={() => onSkip(routine.id)}>건너뛰기</Button>
        </dd>
        : <dd className="text-muted-foreground">꺼짐</dd>}
    </dl>
    {editing && <RoutineFormDialog title="루틴 수정" submitLabel="저장"
      initial={{ name: routine.name, place: routine.place, schedule: routine.schedule }}
      onClose={() => setEditing(false)} onSubmit={(input) => { onEdit(routine.id, input); setEditing(false); }} />}
    {confirming && <Dialog open onOpenChange={setConfirming}>
      <DialogContent className="border-0 break-keep data-[theme=dark]:bg-background">
        <DialogTitle>루틴을 삭제할까요?</DialogTitle>
        <DialogDescription>예정된 실행도 함께 취소돼요. 이미 시작된 길안내는 차량에서 끝내야 해요.</DialogDescription>
        <DialogFooter>
          <DialogClose asChild><Button variant="secondary">취소</Button></DialogClose>
          <DialogClose asChild><Button variant="destructive" onClick={() => onDelete(routine.id)}>삭제</Button></DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </Card></li>;
}

// 차량에서는 시간 휠·장소 검색을 쓰지 않는다. 제안된 시간 그대로 승인하거나 거절만 한다. 🚧 제안 카드 자체는 M2(찬호) 담당, 참고용.
function CarProposalCard({ proposal, onApprove, onReject }: {
  proposal: RoutineProposal; onApprove: (proposal: RoutineProposal, time: string) => void; onReject: (id: string) => void;
}) {
  return <Card data-testid="proposal-card" role="group" aria-labelledby={`${proposal.id}-title`}
    className="grid gap-10 border-0 bg-primary p-10 text-primary-foreground">
    <div className="grid gap-3">
      <h2 id={`${proposal.id}-title`} className="text-4xl leading-tight font-semibold tracking-tight">{routineName(proposal.place)}</h2>
      <p className="text-xl opacity-80">최근 평일 아침 이동 기록을 바탕으로 제안해요.</p>
    </div>
    <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-6 gap-y-3 text-xl">
      <dt className="opacity-70">반복</dt><dd>{repeatLabel(proposal.schedule)}</dd>
      <dt className="opacity-70">출발 예정</dt><dd>{formatClock(proposal.schedule.time)}</dd>
    </dl>
    <div className="grid gap-4">
      <div className="grid max-w-2xl grid-cols-2 gap-6">
        <Button size="lg" variant="secondary" className="bg-primary-pressed text-primary-foreground hover:bg-primary-hover active:bg-primary-pressed" onClick={() => onReject(proposal.id)}>거절</Button>
        <Button size="lg" variant="secondary" onClick={() => onApprove(proposal, proposal.schedule.time)}>승인</Button>
      </div>
      <p className="text-lg opacity-70">시간을 바꾸려면 휴대폰에서 승인해주세요.</p>
    </div>
  </Card>;
}

// 차량에서는 켜기·끄기와 건너뛰기만. 이름·목적지·시간 수정과 추가·삭제는 폰에서.
function CarRoutineRow({ routine, onSkip, onToggle }: { routine: Routine; onSkip: (id: string) => void; onToggle: (id: string) => void }) {
  const active = routine.status === 'active';
  return <li data-testid="routine-card" data-status={routine.status}>
    <Card className="flex items-center gap-8 border-0 p-8">
      <Switch large checked={active} label={`${routine.name} 켜기`} onChange={() => onToggle(routine.id)} />
      <div className="grid min-w-0 flex-1 gap-1">
        <h3 className={`truncate text-2xl font-semibold ${active ? '' : 'text-muted-foreground'}`}>{routine.name}</h3>
        <p className="truncate text-xl text-muted-foreground tabular-nums">
          {formatSchedule(routine.schedule)} · {active ? `다음 ${formatDateTime(routine.nextRunAt)}` : '꺼짐'}
        </p>
      </div>
      {active && <Button size="lg" variant="secondary" className="shrink-0" onClick={() => onSkip(routine.id)}>건너뛰기</Button>}
    </Card>
  </li>;
}

function CarRoutineList({ routines }: { routines: Routine[] }) {
  return <div className="grid gap-8 break-keep">
    <Toast />
    {routines.length
      ? <ul className="grid gap-4">
        {routines.map((routine) => <CarRoutineRow key={routine.id} routine={routine} onSkip={mockActions.skipNext} onToggle={mockActions.toggle} />)}
      </ul>
      : <EmptyState title="루틴이 없어요" description="휴대폰에서 제안을 승인하거나 직접 추가할 수 있어요." />}
    <p className="text-lg text-muted-foreground">수정·추가·삭제는 휴대폰에서 할 수 있어요.</p>
  </div>;
}

// 🚧 등록 위치 미정: 트랙 A의 "근거와 제안" 자리에 둘지, 트랙 B 메뉴로 둘지 진민 확인 대기.
export function ProposalPage() {
  const device = useDeviceProfile();
  const { proposals } = useMockStore();
  if (device === 'car') {
    return <div className="grid gap-8 break-keep">
      <Toast />
      {proposals.length
        ? proposals.map((proposal) => <CarProposalCard key={proposal.id} proposal={proposal} onApprove={mockActions.approve} onReject={mockActions.reject} />)
        : <EmptyState title="새 제안이 없어요" description="이동 기록이 쌓이면 여기서 제안해요." />}
    </div>;
  }
  return <div className="grid gap-10 break-keep">
    <PageHeading title="제안" />
    <Toast />
    {proposals.length
      ? <div className="grid gap-4">
        {proposals.map((proposal) => <ProposalCard key={proposal.id} proposal={proposal} onApprove={mockActions.approve} onReject={mockActions.reject} />)}
      </div>
      : <EmptyState title="새 제안이 없어요" description="이동 기록이 쌓이면 여기서 제안해요." />}
  </div>;
}

export function AutomationPage() {
  const device = useDeviceProfile();
  const { routines } = useMockStore();
  const [adding, setAdding] = useState(false);
  if (device === 'car') return <CarRoutineList routines={routines} />;
  return <div className="grid gap-10 break-keep">
    <PageHeading title="루틴 관리" />
    <Toast />
    <section aria-labelledby="routines-heading" className="grid gap-4">
      <div className="flex items-center justify-between gap-4">
        <h2 id="routines-heading" className="text-sm font-medium text-muted-foreground">내 루틴</h2>
        <Button variant="ghost" size="sm" aria-label="루틴 추가" className="-my-2 -mr-3 px-3 text-muted-foreground" onClick={() => setAdding(true)}>
          <PlusIcon className="size-5" />
        </Button>
      </div>
      {routines.length
        ? <ul className="grid gap-4">
          {routines.map((routine) => <RoutineRow key={routine.id} routine={routine} onEdit={mockActions.edit} onSkip={mockActions.skipNext} onToggle={mockActions.toggle} onDelete={mockActions.remove} />)}
        </ul>
        : <EmptyState title="루틴이 없어요" description="제안을 승인하거나 직접 추가해보세요." />}
    </section>
    {adding && <RoutineFormDialog title="루틴 추가" submitLabel="추가" onClose={() => setAdding(false)}
      onSubmit={(input) => { mockActions.create(input); setAdding(false); }} />}
  </div>;
}

// 트랙 A의 "근거와 제안" 자리를 트랙 B 단독 실행에서만 대신한다. 메뉴 이름·아이콘은 트랙 A 등록과 같게 둔다.
export const proposalFeature: FeatureEntry = {
  id: 'proposals',
  path: '/proposals',
  label: '제안',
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
