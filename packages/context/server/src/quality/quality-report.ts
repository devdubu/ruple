// Runs the real judgments on the realistic history and grades them. Works inside a transaction the caller rolls back.
import { eq, inArray } from 'drizzle-orm';
import { runAccumulationJudgment } from '../accumulation/accumulation-store';
import { runCommuteJudgment } from '../commute/commute-store';
import * as schema from '../db/schema';
import type { ProposalCondition } from '../proposal/conditions';
import type { Db } from '../runtime-types';
import { loadScenario } from '../synthetic/load';
import { buildHistory, historyCut, personas, type History, type Persona } from '../synthetic/realistic-history';
import { runVisitJudgment } from '../visit/visit-store';
import { addScores, emptyScore, median, scoreUser, type JudgedProposal, type Score } from './score-quality';

const minutes = (hhmm: string | null) => (hhmm ? Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)) : null);

async function measure(tx: Db, history: History) {
  const { subjectRef } = history;
  await loadScenario(tx, history.rows);
  await runVisitJudgment(tx, subjectRef, 'test', historyCut);
  await runCommuteJudgment(tx, subjectRef, 'test', historyCut);
  await runAccumulationJudgment(tx, subjectRef, 'test', historyCut);

  const rows = await tx.select().from(schema.routineProposal).where(eq(schema.routineProposal.subjectRef, subjectRef));
  const proposals: JudgedProposal[] = rows.filter((r) => r.routineKind !== 'maintenance').map((r) => {
    const condition = r.estimatedCondition as ProposalCondition;
    return {
      placeId: r.placeId as string, kind: r.routineKind as JudgedProposal['kind'], firm: r.mode === 'timed' || r.mode === 'propose',
      departureMin: condition.kind === 'commute' ? minutes(condition.departure) : null,
      weekdays: condition.kind === 'commute' ? condition.weekdays : undefined,
      nextDueAt: condition.kind === 'accumulation' && condition.nextDueAt ? new Date(condition.nextDueAt) : null,
    };
  });
  const passBy = history.passByPlaceIds.length
    ? await tx.select({ id: schema.placeVisit.id }).from(schema.placeVisit).where(inArray(schema.placeVisit.placeId, history.passByPlaceIds))
    : [];
  return { score: scoreUser(history.routines, proposals), passByVisits: passBy.length };
}

export interface PersonaReport {
  persona: Persona;
  users: number;
  score: Score;
  passByVisits: number;
  medianDepartureErrorMin: number | null;
  medianDueErrorDays: number | null;
}

export async function qualityReport(tx: Db, seeds: number, firstSeed = 1): Promise<PersonaReport[]> {
  const reports: PersonaReport[] = [];
  for (const persona of personas) {
    let score = emptyScore();
    let passByVisits = 0;
    for (let seed = firstSeed; seed < firstSeed + seeds; seed += 1) {
      const result = await measure(tx, buildHistory(persona, seed));
      score = addScores(score, result.score);
      passByVisits += result.passByVisits;
    }
    reports.push({ persona, users: seeds, score, passByVisits, medianDepartureErrorMin: median(score.departureErrorsMin),
      medianDueErrorDays: median(score.dueErrorsDays) });
  }
  return reports;
}
