import { apiErrorDetails } from '@ruple/platform-client';
import { Art, art, AsyncContent, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, useDeviceProfile } from '@ruple/presentation';
import { useCommuteBriefing, type CarReady, type CommuteBriefing as Briefing, type TransitReady, type Unavailable, type VehicleFact } from './api';

const unavailableText: Record<Unavailable['reason'], string> = {
  not_configured: '교통 정보가 아직 연결되지 않았어요',
  quota_exceeded: '오늘 확인할 수 있는 횟수를 다 썼어요',
  no_result: '경로를 찾지 못했어요',
  provider_error: '지금은 확인하지 못했어요',
  invalid_response: '지금은 확인하지 못했어요',
};

// Inside a tile: a short word where the minutes would be. The full sentence appears once under the tiles, not twice.
const unavailableShort: Record<Unavailable['reason'], string> = {
  not_configured: '연결 전', quota_exceeded: '오늘 조회 끝', no_result: '경로 없음', provider_error: '확인 실패', invalid_response: '확인 실패',
};

const wholeMinutes = (seconds: number) => Math.round(seconds / 60);
const minutes = (seconds: number) => `${wholeMinutes(seconds)}분`;
const won = (value: number) => `${value.toLocaleString('ko-KR')}원`;
const seoulTime = (iso: string) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
const seoulDateTime = (iso: string) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

/** One way to get there: a picture, the minutes in large type, and one small line of detail. */
function Tile({ label, picture, answer, durationS, detail, faster }: {
  label: string; picture: string; answer: { status: 'ok' } | Unavailable; durationS: number | null; detail: string; faster: boolean;
}) {
  return <div className={`grid content-start gap-2 rounded-lg border p-4 ${faster ? 'border-primary bg-primary/5' : ''}`}>
    <div className="flex items-center gap-2"><Art src={picture} size="sm" /><p className="text-base font-medium">{label}</p></div>
    {answer.status === 'ok' && durationS !== null
      ? <><p className="text-4xl leading-none font-bold tabular-nums">{wholeMinutes(durationS)}<span className="ml-1 text-lg font-semibold">분</span></p>
        <p className="text-sm text-muted-foreground">{detail}</p></>
      : <><p aria-hidden="true" className="text-4xl leading-none font-bold text-muted-foreground">–</p>
        <p className="text-sm text-muted-foreground">{answer.status === 'ok' ? '' : unavailableShort[answer.reason]}</p></>}
  </div>;
}

function carDetail(car: CarReady) {
  const toll = car.tollWon ? ` · 통행료 ${won(car.tollWon)}` : '';
  return `${(car.distanceM / 1000).toFixed(1)}km${toll}`;
}

function carSource(car: CarReady) {
  if (car.source === 'pleos_navigation') return `차량 내비 안내값 · ${seoulTime(car.fetchedAt)} 기준`;
  return `TMAP ${car.basis === 'predicted' ? '출발 시각 예측' : '지금 교통'} · ${seoulTime(car.fetchedAt)} 확인`;
}

function transitDetail(transit: TransitReady) {
  const fare = transit.fareWon === null ? '' : ` · ${won(transit.fareWon)}`;
  return `환승 ${transit.transfers}회 · 도보 ${minutes(transit.walkS)}${fare}`;
}

/** The difference of the two times shown on the card, so the numbers on the screen add up. */
/** Someone who drives nearly every day only needs telling when the other way is clearly better today. */
const mostlyDrives = (habit: NonNullable<Briefing['trip']>['habit']) => habit.driveDays >= habit.weekdays * 0.7;
const NOTABLE_GAP_MIN = 10;

function comparisonText(trip: NonNullable<Briefing['trip']>) {
  const { comparison, car, transit, habit } = trip;
  if (!comparison || car.status !== 'ok' || transit.status !== 'ok') return null;
  if (comparison.faster === 'similar') return '자동차와 대중교통이 비슷하게 걸려요';
  const gap = Math.abs(wholeMinutes(car.durationS) - wholeMinutes(transit.durationS));
  if (comparison.faster === 'transit' && mostlyDrives(habit) && gap >= NOTABLE_GAP_MIN) return `오늘은 대중교통이 ${gap}분 더 빨라요`;
  return `${comparison.faster === 'car' ? '자동차가' : '대중교통이'} ${gap}분 더 빨라요`;
}

/** Today's drive against my own usual drive. TMAP gives the first, the car's records the second. */
function versusUsual(trip: NonNullable<Briefing['trip']>) {
  const { car, habit } = trip;
  if (car.status !== 'ok' || habit.usualDriveS === null) return null;
  const gap = wholeMinutes(car.durationS) - wholeMinutes(habit.usualDriveS);
  const usual = `평소 ${minutes(habit.usualDriveS)}`;
  if (Math.abs(gap) < 5) return `${usual}와 비슷해요`;
  return `${usual}보다 ${Math.abs(gap)}분 ${gap > 0 ? '더 걸려요' : '덜 걸려요'}`;
}

function habitText(habit: NonNullable<Briefing['trip']>['habit']) {
  if (!habit.driveDays) return '최근 4주 차로 출근한 기록이 없어요';
  return `최근 4주 평일 ${habit.weekdays}일 중 ${habit.driveDays}일 차로 출근하셨어요`;
}

const factLabels: Record<string, (value: number | string) => [string, string]> = {
  // The car sends 32-bit floats, so 19.1 arrives as 19.100000381469727.
  ev_soc_percent: (v) => ['배터리', `${Math.round(Number(v))}%`],
  fuel_percent: (v) => ['연료', `${Math.round(Number(v))}%`],
  range_remaining_m: (v) => ['주행 가능 거리', `${Math.round(Number(v) / 1000)}km`],
  cabin_temperature_c: (v) => ['실내 온도', `${Math.round(Number(v) * 10) / 10}℃`],
  door_lock: (v) => ['문', v === 'LOCKED' ? '잠김' : '열림'],
};

function VehicleFacts({ facts }: { facts: VehicleFact[] }) {
  const shown = facts.filter((fact) => fact.value !== null && (fact.status === 'present' || fact.status === 'stale') && factLabels[fact.metric]);
  if (!shown.length) return <p className="text-sm text-muted-foreground">받은 차량 상태가 아직 없어요</p>;
  const latest = shown.map((fact) => fact.lastConfirmedAt ?? fact.receivedAt).sort().at(-1) as string;
  return <div className="grid gap-2">
    <dl className="flex flex-wrap gap-2 text-sm">
      {shown.map((fact) => {
        const [label, value] = factLabels[fact.metric](fact.value as number | string);
        return <div key={`${fact.metric}:${fact.area ?? ''}`} className="flex items-baseline gap-1.5 rounded-full bg-muted px-3 py-1.5">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-base font-semibold">{value}{fact.status === 'stale' ? ' (오래된 값)' : ''}</dd>
        </div>;
      })}
    </dl>
    <p className="text-xs text-muted-foreground">차량에서 마지막으로 받은 값 · {seoulDateTime(latest)}</p>
  </div>;
}

function Body({ briefing }: { briefing: Briefing }) {
  const { trip } = briefing;
  if (!trip) {
    const missing = briefing.missingPlaces.map((place) => (place === 'home' ? '집' : '회사')).join(', ');
    return <Card>
      <CardHeader><CardTitle>내비 즐겨찾기에 {missing} 등록이 필요해요</CardTitle>
        <CardDescription>등록하면 출근 시간을 자동차와 대중교통으로 비교해 드려요.</CardDescription></CardHeader>
      <CardContent><VehicleFacts facts={briefing.vehicle} /></CardContent>
    </Card>;
  }
  const leaving = trip.departure ? `${trip.departure.basis === 'approved' ? '승인한' : '평소'} ${trip.departure.localTime} 출발 기준` : '지금 출발 기준';
  return <Card>
    <CardHeader>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>{comparisonText(trip) ?? `${trip.to.name ?? '회사'}까지`}</CardTitle>
        {briefing.dataMode === 'test' && <Badge tone="warning">시험 자료</Badge>}
      </div>
      <CardDescription>{trip.from.name ?? '집'} → {trip.to.name ?? '회사'} · {leaving}</CardDescription>
    </CardHeader>
    <CardContent className="grid gap-4">
      <div className="grid grid-cols-2 gap-3">
        <Tile label="자동차" picture={art.car} answer={trip.car} durationS={trip.car.status === 'ok' ? trip.car.durationS : null}
          detail={trip.car.status === 'ok' ? carDetail(trip.car) : ''} faster={trip.comparison?.faster === 'car'} />
        <Tile label="대중교통" picture={art.transit} answer={trip.transit} durationS={trip.transit.status === 'ok' ? trip.transit.durationS : null}
          detail={trip.transit.status === 'ok' ? transitDetail(trip.transit) : ''} faster={trip.comparison?.faster === 'transit'} />
      </div>
      {[...new Set([trip.car, trip.transit].flatMap((answer) => (answer.status === 'ok' ? [] : [unavailableText[answer.reason]])))]
        .map((text) => <p key={text} className="text-sm text-muted-foreground">{text}</p>)}
      {versusUsual(trip) && <p className="text-base font-medium">{versusUsual(trip)}</p>}
      <VehicleFacts facts={briefing.vehicle} />
      <p className="text-xs text-muted-foreground">
        {[trip.car.status === 'ok' ? carSource(trip.car) : null,
          trip.transit.status === 'ok' ? `대중교통 TMAP 지금 시각 기준 · ${seoulTime(trip.transit.fetchedAt)} 확인` : null,
          `${habitText(trip.habit)} · 차량 기록 기준`].filter(Boolean).join(' / ')}
      </p>
    </CardContent>
  </Card>;
}

export function CommuteBriefing() {
  const surface = useDeviceProfile() === 'car' ? 'car' : 'phone';
  const briefing = useCommuteBriefing(surface);
  const failure = briefing.error ? apiErrorDetails(briefing.error) : undefined;
  return <section className="grid gap-4" aria-labelledby="commute-briefing-title">
    <h2 id="commute-briefing-title" className="text-lg font-semibold">출근 미리보기</h2>
    <AsyncContent data={briefing.data} isPending={briefing.isPending} isError={briefing.isError} fetchStatus={briefing.fetchStatus}
      isEmpty={() => false} errorMessage={failure?.message} requestId={failure?.requestId} onRetry={() => void briefing.refetch()}
      emptyTitle="" emptyDescription="">
      {(value) => <Body briefing={value} />}
    </AsyncContent>
  </section>;
}
