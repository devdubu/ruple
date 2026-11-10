// Test helper: puts scenarios S2, S3, S4 (and S6) through visit judgment, the S4 answer and accumulation judgment
// inside a test transaction. Excluded from the build (tsconfig.build.json).
import { stableId } from '../ids';
import { runAccumulationJudgment } from '../accumulation/accumulation-store';
import type { Db } from '../runtime-types';
import { seoulTime } from '../synthetic/commute-scenario';
import {
  buildCoreScenarios, buildMaintenanceAnswer, carWashScenario, maintenanceScenario, singleVisitScenario,
} from '../synthetic/core-scenarios';
import { loadScenario } from '../synthetic/load';
import { runVisitJudgment, visitIdFor } from '../visit/visit-store';
import { clearSubjects } from './clear-subjects';

export const coreJudgedAt = new Date('2026-11-02T00:00:00+09:00');
export const coreSubjects = [carWashScenario.subjectRef, singleVisitScenario.subjectRef, maintenanceScenario.subjectRef];

export async function prepareCoreFlow(tx: Db) {
  await clearSubjects(tx, ['synthetic-user-01', ...coreSubjects, 'synthetic-user-06']);
  for (const { rows } of buildCoreScenarios()) await loadScenario(tx, rows);
  for (const subject of coreSubjects) await runVisitJudgment(tx, subject, 'test', coreJudgedAt);
  const s4 = maintenanceScenario;
  await loadScenario(tx, buildMaintenanceAnswer(visitIdFor(s4.subjectRef, 'test', {
    placeId: stableId(`${s4.ref}:place:${s4.place.key}`), arrivedAt: seoulTime(s4.visit.date, s4.visit.enter) })));
  for (const subject of coreSubjects) await runAccumulationJudgment(tx, subject, 'test', coreJudgedAt);
}
