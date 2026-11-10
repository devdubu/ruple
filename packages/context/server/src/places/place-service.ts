// What the HTTP layer needs for the learned places screen.
import type { Clock, Db, Principal } from '../runtime-types';
import { forgetPlace, listLearnedPlaces, releaseProposalHold, setLearningExcluded, type LearnedPlace } from './learned-places';
import { readEvidenceContext, readPlaceOptions, type EvidenceContext, type PlaceOption, type PlaceOptions } from './place-facts';

export type { EvidenceContext, LearnedPlace, PlaceOption, PlaceOptions };

export interface PlaceService {
  evidenceContext(subjectRef: string, placeId: string): Promise<EvidenceContext>;
  options(principal: Principal): Promise<PlaceOptions>;
  list(subjectRef: string): Promise<{ places: LearnedPlace[] }>;
  setLearning(subjectRef: string, placeId: string, excluded: boolean): Promise<{ placeId: string; learningExcluded: boolean }>;
  forget(subjectRef: string, placeId: string): Promise<{ placeId: string; forgotten: boolean }>;
  release(principal: Principal, proposalId: string): Promise<{ proposalId: string; released: boolean }>;
}

export function createPlaceService(db: Db, clock: Clock): PlaceService {
  return {
    evidenceContext: (subjectRef, placeId) => readEvidenceContext(db, subjectRef, placeId, clock.now()),
    options: (principal) => readPlaceOptions(db, principal, clock.now()),
    list: (subjectRef) => listLearnedPlaces(db, subjectRef, clock.now()),
    setLearning: (subjectRef, placeId, excluded) => setLearningExcluded(db, subjectRef, placeId, excluded, clock),
    forget: (subjectRef, placeId) => forgetPlace(db, subjectRef, placeId, clock),
    release: (principal, proposalId) => releaseProposalHold(db, principal, proposalId, clock),
  };
}
