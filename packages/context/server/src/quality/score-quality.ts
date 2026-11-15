// Grades judgments against what the synthetic history knows to be true. This is judgment quality on synthetic data,
// not accuracy for real users. Pure function.

export interface JudgedProposal {
  placeId: string;
  kind: 'commute' | 'accumulation';
  firm: boolean;
  departureMin: number | null;
  nextDueAt: Date | null;
  /** Commute weekdays (ISO, 1 = Monday). */
  weekdays?: number[];
}

export interface TruthInput {
  kind: 'commute' | 'accumulation';
  placeId: string;
  firm: boolean;
  departuresAfterCut: number[];
  visitsAfterCut: Date[];
  /** Commute weekdays; the synthetic history commutes Monday to Friday unless it says otherwise. */
  weekdays?: number[];
}

export interface Score {
  /** Should be a confident proposal. */
  firmRoutines: number;
  hit: number;
  /** Right place, but it only asked. */
  softened: number;
  missed: number;
  /** Should have asked or held back, but proposed with confidence. */
  overAsserted: number;
  /** Confident proposal for something that is not a routine at all. */
  falseFirm: number;
  /** Question about something that is not a routine. */
  falseAsk: number;
  departureErrorsMin: number[];
  dueErrorsDays: number[];
  /** Confident commute proposals whose weekdays are not the ones the user commutes on. */
  weekdayMisses: number;
}

export const emptyScore = (): Score => ({ firmRoutines: 0, hit: 0, softened: 0, missed: 0, overAsserted: 0, falseFirm: 0, falseAsk: 0,
  departureErrorsMin: [], dueErrorsDays: [], weekdayMisses: 0 });

const DAY = 86_400_000;
export function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function scoreUser(truth: TruthInput[], proposals: JudgedProposal[]): Score {
  const score = emptyScore();
  const key = (p: { kind: string; placeId: string }) => `${p.kind}:${p.placeId}`;
  const byKey = new Map(proposals.map((p) => [key(p), p]));
  for (const routine of truth) {
    const judged = byKey.get(key(routine));
    byKey.delete(key(routine));
    if (!routine.firm) {
      if (judged?.firm) score.overAsserted += 1;
      continue;
    }
    score.firmRoutines += 1;
    if (!judged) { score.missed += 1; continue; }
    if (!judged.firm) { score.softened += 1; continue; }
    score.hit += 1;
    const actual = median(routine.departuresAfterCut);
    if (judged.departureMin !== null && actual !== null) score.departureErrorsMin.push(Math.abs(judged.departureMin - actual));
    const truthDays = (routine.weekdays ?? [1, 2, 3, 4, 5]).join();
    if (routine.kind === 'commute' && judged.weekdays && [...judged.weekdays].sort().join() !== truthDays) score.weekdayMisses += 1;
    const nextVisit = routine.visitsAfterCut[0];
    if (judged.nextDueAt && nextVisit) score.dueErrorsDays.push(Math.abs(judged.nextDueAt.getTime() - nextVisit.getTime()) / DAY);
  }
  for (const judged of byKey.values()) {
    if (judged.firm) score.falseFirm += 1; else score.falseAsk += 1;
  }
  return score;
}

export function addScores(a: Score, b: Score): Score {
  return { firmRoutines: a.firmRoutines + b.firmRoutines, hit: a.hit + b.hit, softened: a.softened + b.softened, missed: a.missed + b.missed,
    overAsserted: a.overAsserted + b.overAsserted, falseFirm: a.falseFirm + b.falseFirm, falseAsk: a.falseAsk + b.falseAsk,
    departureErrorsMin: [...a.departureErrorsMin, ...b.departureErrorsMin], dueErrorsDays: [...a.dueErrorsDays, ...b.dueErrorsDays],
    weekdayMisses: a.weekdayMisses + b.weekdayMisses };
}
