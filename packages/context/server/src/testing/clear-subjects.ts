// Test helper: removes every row of the given synthetic subjects inside a test transaction, so a DB test does not
// depend on what earlier local runs left behind. Call it only inside a transaction that is rolled back.
// Excluded from the build (tsconfig.build.json).
import { inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Db } from '../runtime-types';

export async function clearSubjects(tx: Db, subjects: string[]) {
  // Only a transaction has rollback(); `instanceof` fails when two copies of drizzle are loaded.
  if (typeof (tx as { rollback?: unknown }).rollback !== 'function') {
    throw new Error('clearSubjects runs only inside a test transaction');
  }
  const evidenceIds = tx.select({ id: schema.evidence.id }).from(schema.evidence)
    .where(inArray(schema.evidence.subjectRef, subjects));
  const proposalIds = tx.select({ id: schema.routineProposal.proposalId }).from(schema.routineProposal)
    .where(inArray(schema.routineProposal.subjectRef, subjects));
  const patternIds = tx.select({ id: schema.personalPattern.id }).from(schema.personalPattern)
    .where(inArray(schema.personalPattern.subjectRef, subjects));
  const visitIds = tx.select({ id: schema.placeVisit.id }).from(schema.placeVisit)
    .where(inArray(schema.placeVisit.subjectRef, subjects));

  // Children before parents (foreign keys).
  await tx.delete(schema.routineTuning).where(inArray(schema.routineTuning.subjectRef, subjects));
  await tx.delete(schema.outboxEvent).where(inArray(schema.outboxEvent.subjectRef, subjects));
  await tx.delete(schema.accumulationBaseline).where(inArray(schema.accumulationBaseline.subjectRef, subjects));
  await tx.delete(schema.proposalResponse).where(inArray(schema.proposalResponse.subjectRef, subjects));
  await tx.delete(schema.proposalEvidence).where(inArray(schema.proposalEvidence.proposalId, proposalIds));
  await tx.delete(schema.routineProposal).where(inArray(schema.routineProposal.subjectRef, subjects));
  await tx.delete(schema.patternEvidence).where(inArray(schema.patternEvidence.patternId, patternIds));
  await tx.delete(schema.personalPattern).where(inArray(schema.personalPattern.subjectRef, subjects));
  await tx.delete(schema.userDeclaration).where(inArray(schema.userDeclaration.evidenceId, evidenceIds));
  await tx.delete(schema.placeVisitEvidence).where(inArray(schema.placeVisitEvidence.visitId, visitIds));
  await tx.delete(schema.placeVisit).where(inArray(schema.placeVisit.subjectRef, subjects));
  await tx.delete(schema.userFeedback).where(inArray(schema.userFeedback.evidenceId, evidenceIds));
  await tx.delete(schema.vehicleStateReading).where(inArray(schema.vehicleStateReading.evidenceId, evidenceIds));
  await tx.delete(schema.destinationObservation).where(inArray(schema.destinationObservation.evidenceId, evidenceIds));
  await tx.delete(schema.visitObservation).where(inArray(schema.visitObservation.evidenceId, evidenceIds));
  await tx.delete(schema.placeListItem).where(inArray(schema.placeListItem.evidenceId, evidenceIds));
  await tx.delete(schema.evidenceIngestEvent).where(inArray(schema.evidenceIngestEvent.subjectRef, subjects));
  await tx.delete(schema.evidence).where(inArray(schema.evidence.subjectRef, subjects));
  await tx.delete(schema.geofence).where(inArray(schema.geofence.subjectRef, subjects));
  await tx.delete(schema.place).where(inArray(schema.place.subjectRef, subjects));
}
