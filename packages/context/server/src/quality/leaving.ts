// How "when you leave home" (judge-commute leavingFor, 2026-11-13) does on the realistic history. Pure, no database.
// The judgment sees only what happened before the cut day; the departures after it grade the window it chose.
import { formatMinutes, judgeCommute, type CommuteDecision, type CommuteInput, type VisitInput } from '../commute/judge-commute';
import { buildHistory, historyCut, personas, type History, type Persona } from '../synthetic/realistic-history';

export interface LeavingRow {
  persona: Persona;
  users: number;
  /** Proposals with the switch off and on. */
  timedOff: number;
  timedOn: number;
  confirmOff: number;
  confirmOn: number;
  /** Confirm cards that offer leaving home. */
  leaving: number;
  /** Users whose timed proposal changed when the switch was turned on (should be 0). */
  timedChanged: number;
  /** Departures after the cut, and how many fell inside the window the card offered. */
  laterDepartures: number;
  inside: number;
  medianWidthMin: number | null;
}

/** The judgment input exactly as the database would give it: the raw zone events before the cut and the bookmarks. */
export function inputOf(history: History): CommuteInput {
  const evidence = new Map(history.rows.evidence.map((e) => [e.id, e]));
  const visits: VisitInput[] = history.rows.visitObservations.flatMap((v) => {
    const e = evidence.get(v.evidenceId);
    const at = (e?.observedAt ?? e?.receivedAt) as Date | undefined;
    if (!e?.placeId || !at || at >= historyCut) return [];
    return [{ evidenceId: v.evidenceId, placeId: e.placeId, kind: v.visitKind as VisitInput['kind'], at,
      tripDurationS: v.tripDurationS ?? null, synthetic: true }];
  });
  const item = (category: string) => history.rows.placeListItems.find((i) => i.category === category && i.hasContent)?.placeId ?? undefined;
  return { now: historyCut, registered: { homePlaceId: item('HOME'), officePlaceId: item('OFFICE') }, visits };
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const median = (values: number[]) => (values.length ? [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)] : null);

/** One user, for reading by eye: the departures the judgment saw, the card, and what happened afterwards. */
export function leavingCase(persona: Persona, seed: number) {
  const history = buildHistory(persona, seed);
  const decision: CommuteDecision = judgeCommute(inputOf(history), { leaving: true });
  const later = history.routines.find((r) => r.kind === 'commute')?.departuresAfterCut ?? [];
  const window = decision.leaving?.between.map(minutes);
  return {
    subjectRef: history.subjectRef,
    outcome: decision.outcome,
    departure: decision.departure ?? null,
    leaving: decision.leaving ?? null,
    seen: decision.days.map((d) => `${d.date} ${d.departureMin === undefined ? '--:--' : formatMinutes(d.departureMin)}`),
    later: later.map((m) => `${formatMinutes(m)}${window ? (m >= window[0] && m <= window[1] ? ' 안' : ' 밖') : ''}`),
  };
}

export function leavingReport(users: number, firstSeed = 1): LeavingRow[] {
  return personas.map((persona) => {
    const row: LeavingRow = { persona, users, timedOff: 0, timedOn: 0, confirmOff: 0, confirmOn: 0, leaving: 0, timedChanged: 0,
      laterDepartures: 0, inside: 0, medianWidthMin: null };
    const widths: number[] = [];
    for (let seed = firstSeed; seed < firstSeed + users; seed += 1) {
      const history = buildHistory(persona, seed);
      const input = inputOf(history);
      const off = judgeCommute(input);
      const on = judgeCommute(input, { leaving: true });
      if (off.outcome === 'timed_proposal') row.timedOff += 1;
      if (on.outcome === 'timed_proposal') row.timedOn += 1;
      if (off.outcome === 'confirm_proposal') row.confirmOff += 1;
      if (on.outcome === 'confirm_proposal') row.confirmOn += 1;
      if (off.outcome === 'timed_proposal' && (on.outcome !== 'timed_proposal' || on.departure !== off.departure)) row.timedChanged += 1;
      if (!on.leaving) continue;
      row.leaving += 1;
      const [from, to] = on.leaving.between.map(minutes);
      widths.push(to - from);
      for (const m of history.routines.find((r) => r.kind === 'commute')?.departuresAfterCut ?? []) {
        row.laterDepartures += 1;
        if (m >= from && m <= to) row.inside += 1;
      }
    }
    row.medianWidthMin = median(widths);
    return row;
  });
}
