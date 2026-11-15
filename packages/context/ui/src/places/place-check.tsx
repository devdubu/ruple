import { apiErrorDetails, serviceQueryKey, useApiClient, useMutation, useQuery, useQueryClient } from '@ruple/platform-client';
import {
  Art, art, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, OilIcon, RepairIcon, TireIcon, UnknownIcon, useDeviceProfile,
} from '@ruple/presentation';
import { useState, type ComponentType } from 'react';

// Follows the draft contract context-place-check 0.1.0.

type Item = 'engine_oil' | 'tire' | 'other' | 'unknown';
interface PlaceCheck {
  placeId: string; placeName: string; visitId: string; arrivedAt: string; question: 'is_maintenance' | 'item_done';
  match: { provider: 'tmap'; name: string; businessCategory: string; distanceM: number; fetchedAt: string } | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
function decodeChecks(value: unknown): PlaceCheck[] {
  if (!isRecord(value) || !Array.isArray(value.checks)) throw new Error('Unexpected place checks');
  return value.checks as PlaceCheck[];
}

const checksKey = serviceQueryKey('context', 'place-checks');
// Each answer carries an icon, so the four choices read at a glance (oil drop, tyre, wrench, question mark).
const items: [Item, string, ComponentType<{ className?: string; 'aria-hidden'?: boolean }>][] = [
  ['engine_oil', '엔진오일 교체', OilIcon], ['tire', '타이어', TireIcon], ['other', '그 외 정비', RepairIcon], ['unknown', '잘 모르겠어요', UnknownIcon],
];
const seoulDay = (iso: string) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' }).format(new Date(iso));

function useAnswer(check: PlaceCheck) {
  const api = useApiClient('context');
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (body: { isMaintenance: boolean; itemDone?: Item }) => api.request(`/api/v1/context/place-checks/${check.placeId}/answer`,
      (value) => value, { method: 'POST', body: { visitId: check.visitId, ...body } }),
    onSettled: async () => {
      await Promise.all([queries.invalidateQueries({ queryKey: checksKey }), queries.invalidateQueries({ queryKey: serviceQueryKey('context', 'proposals') })]);
    },
  });
}

function CheckCard({ check }: { check: PlaceCheck }) {
  const answer = useAnswer(check);
  const [confirmed, setConfirmed] = useState(check.question === 'item_done');
  const failure = answer.error ? apiErrorDetails(answer.error) : null;
  const title = confirmed ? `${check.placeName}에서 무엇을 정비했나요?` : `${check.placeName}은(는) 정비소인가요?`;
  const reason = check.match ? `TMAP 업종: ${check.match.businessCategory} · ` : '';
  return <Card>
    <CardHeader>
      <div className="flex items-start gap-3">
        <Art src={art.maintenance} size="sm" />
        <div className="grid min-w-0 gap-1">
          <CardTitle className="text-xl">{title}</CardTitle>
          <CardDescription>{reason}{seoulDay(check.arrivedAt)} 방문</CardDescription>
        </div>
      </div>
    </CardHeader>
    <CardContent className="grid gap-3">
      {failure && <p role="alert" className="text-sm text-destructive">{failure.message}</p>}
      <div className="grid grid-cols-2 gap-2">
        {confirmed
          // Icon above the words, like a tile: beside them the icon pushed "엔진오일 교체" onto two lines on a 375px phone.
          ? items.map(([item, label, Icon]) => <Button key={item} variant="secondary" disabled={answer.isPending} className="h-auto flex-col gap-1.5 py-3"
              onClick={() => answer.mutate({ isMaintenance: true, itemDone: item })}><Icon aria-hidden className="size-6 shrink-0" />{label}</Button>)
          : <>
              <Button size="lg" onClick={() => setConfirmed(true)}>맞아요</Button>
              <Button size="lg" variant="secondary" pending={answer.isPending} onClick={() => answer.mutate({ isMaintenance: false })}>아니에요</Button>
            </>}
      </div>
    </CardContent>
  </Card>;
}

/**
 * One question at a time, and never while driving: in the car the server asks only while it is parked. Just after
 * leaving a repair shop is when the user remembers best what was done. A failed lookup shows nothing: this card is optional.
 */
export function PlaceChecks() {
  const api = useApiClient('context');
  const surface = useDeviceProfile() === 'car' ? 'car' : 'phone';
  const checks = useQuery({
    queryKey: [...checksKey, surface], staleTime: surface === 'car' ? 0 : 5 * 60_000, refetchOnWindowFocus: false,
    refetchInterval: surface === 'car' ? 60_000 : false,
    queryFn: ({ signal }) => api.get(`/api/v1/context/place-checks?surface=${surface}`, decodeChecks, { signal }),
  });
  const first = checks.data?.[0];
  return first ? <CheckCard key={first.visitId} check={first} /> : null;
}
