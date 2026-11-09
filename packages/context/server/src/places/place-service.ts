// What the HTTP layer needs for the learned places screen.
import type { Clock, Db, Principal } from '../runtime-types';
import { forgetPlace, listLearnedPlaces, releaseProposalHold, setLearningExcluded, type LearnedPlace } from './learned-places';

export type { LearnedPlace };

export interface PlaceService {
  list(subjectRef: string): Promise<{ places: LearnedPlace[] }>;
  setLearning(subjectRef: string, placeId: string, excluded: boolean): Promise<{ placeId: string; learningExcluded: boolean }>;
  forget(subjectRef: string, placeId: string): Promise<{ placeId: string; forgotten: boolean }>;
  release(principal: Principal, proposalId: string): Promise<{ proposalId: string; released: boolean }>;
}

export function createPlaceService(db: Db, clock: Clock): PlaceService {
  return {
    list: (subjectRef) => listLearnedPlaces(db, subjectRef, clock.now()),
    setLearning: (subjectRef, placeId, excluded) => setLearningExcluded(db, subjectRef, placeId, excluded, clock),
    forget: (subjectRef, placeId) => forgetPlace(db, subjectRef, placeId, clock),
    release: (principal, proposalId) => releaseProposalHold(db, principal, proposalId, clock),
  };
}
