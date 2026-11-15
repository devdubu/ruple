import { apiErrorDetails } from '@ruple/platform-client';
import {
  Art, AsyncContent, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, DeleteIcon, Dialog, DialogContent, DialogDescription,
  DialogTitle, DialogTrigger, ExcludeIcon, IncludeIcon, placeArt,
} from '@ruple/presentation';
import { useState } from 'react';
import { useLearnedPlaces, usePlaceAction, type LearnedPlace, type PlaceHold } from './api';

const holdText: Record<string, string> = {
  rejected: '거절해서 잠시 추천하지 않아요',
  rejected_twice: '두 번 거절해서 추천하지 않아요',
  postponed_twice: '연속으로 미뤄서 잠시 추천하지 않아요',
  routine_deleted: '루틴을 지워서 잠시 추천하지 않아요',
  routine_disabled: '루틴을 꺼서 추천하지 않아요',
};
const seoulDay = (iso: string) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' }).format(new Date(iso));

function HoldRow({ hold, busy, onRelease }: { hold: PlaceHold; busy: boolean; onRelease: () => void }) {
  return <div className="flex flex-wrap items-center justify-between gap-2">
    <p className="text-sm">{holdText[hold.reason] ?? '추천하지 않아요'}{hold.until ? ` (${seoulDay(hold.until)}까지)` : ''}</p>
    <Button size="sm" variant="secondary" disabled={busy} onClick={onRelease}>다시 추천 받기</Button>
  </div>;
}

function PlaceCard({ place }: { place: LearnedPlace }) {
  const action = usePlaceAction();
  const [confirming, setConfirming] = useState(false);
  const base = `/api/v1/context/places/${place.placeId}`;
  const name = place.name ?? '이름 없는 장소';
  const failure = action.error ? apiErrorDetails(action.error) : null;
  // The date keeps together ("마지막 11월 7일"), so on a narrow row the line breaks after the dot, not inside the date.
  const keep = (text: string) => text.replace(/ /g, '\u00a0');
  const facts = place.visitCount
    ? `방문 ${place.visitCount}회${place.lastVisitAt ? ` · ${keep(`마지막 ${seoulDay(place.lastVisitAt)}`)}` : ''}`
    : '아직 방문 기록이 없어요';
  // One row per place: picture, name and visits, then two icon buttons (exclude from learning, delete). The text buttons under
  // every card doubled the list height; the labels stay as the buttons' accessible names.
  const notes = place.holds.length > 0 || failure;
  return <Card>
    <CardHeader className={notes ? undefined : 'pb-6'}>
      <div className="flex items-center gap-3">
        <div className={place.learningExcluded ? 'opacity-50 grayscale' : ''}><Art src={placeArt(place.category, place.name)} size="sm" /></div>
        <div className="grid min-w-0 flex-1 gap-1">
          <CardTitle className="truncate">{name}</CardTitle>
          <CardDescription>{facts}</CardDescription>
          {place.learningExcluded && <Badge tone="warning" className="justify-self-start">학습 제외</Badge>}
        </div>
        <div className="-mr-2 flex shrink-0 items-center">
          <Button variant="ghost" size="sm" className="px-3 text-muted-foreground" pending={action.isPending}
            aria-label={place.learningExcluded ? '다시 학습하기' : '학습에서 빼기'}
            onClick={() => action.mutate({ path: `${base}/learning`, body: { excluded: !place.learningExcluded } })}>
            {place.learningExcluded ? <IncludeIcon aria-hidden className="size-5" /> : <ExcludeIcon aria-hidden className="size-5" />}
          </Button>
          <Dialog open={confirming} onOpenChange={setConfirming}>
            <DialogTrigger asChild>
              <Button variant="ghost" size="sm" aria-label="삭제" className="px-3 text-destructive hover:text-destructive" disabled={action.isPending}>
                <DeleteIcon aria-hidden className="size-5" />
              </Button>
            </DialogTrigger>
          <DialogContent>
            <DialogTitle>{name}을(를) 삭제할까요?</DialogTitle>
            <DialogDescription>이 장소의 방문 기록과 기다리는 추천이 사라지고 되돌릴 수 없어요. 이미 등록한 루틴은 그대로 남아요.</DialogDescription>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirming(false)}>취소</Button>
              <Button variant="destructive" onClick={() => { setConfirming(false); action.mutate({ path: `${base}/forget` }); }}>삭제</Button>
            </div>
          </DialogContent>
          </Dialog>
        </div>
      </div>
    </CardHeader>
    {notes && <CardContent className="grid gap-3">
      {place.holds.map((hold) => <HoldRow key={hold.proposalId} hold={hold} busy={action.isPending}
        onRelease={() => action.mutate({ path: `/api/v1/context/proposals/${hold.proposalId}/release` })} />)}
      {failure && <p role="alert" className="text-sm text-destructive">{failure.message}</p>}
    </CardContent>}
  </Card>;
}

export function LearnedPlaces() {
  const places = useLearnedPlaces();
  const failure = places.error ? apiErrorDetails(places.error) : undefined;
  return <section className="grid gap-4" aria-labelledby="learned-places-title">
    <h2 id="learned-places-title" className="text-lg font-semibold">학습한 장소</h2>
    <AsyncContent data={places.data} isPending={places.isPending} isError={places.isError} fetchStatus={places.fetchStatus}
      isEmpty={(items) => items.length === 0} errorMessage={failure?.message} requestId={failure?.requestId}
      onRetry={() => void places.refetch()} emptyTitle="학습한 장소가 없어요"
      emptyDescription="즐겨찾기나 방문한 곳이 여기에 표시돼요. 언제든 학습에서 빼거나 지울 수 있어요.">
      {(items) => <div className="grid gap-4">{items.map((place) => <PlaceCard key={place.placeId} place={place} />)}</div>}
    </AsyncContent>
  </section>;
}
