// What the HTTP layer needs for the screens that use TMAP: commute briefing, place search and place checks.
import type { StoredAnswer, StoredRoutes } from '../external/stored-routes';
import type { PlaceMatch } from '../external/tmap-client';
import type { Clock, Db, Principal } from '../runtime-types';
import { answerPlaceCheck, readPlaceChecks, type PlaceCheckAnswer, type PlaceCheckResult, type PlaceChecks } from '../places/place-checks';
import { readCommuteBriefing, type BriefingSurface, type CommuteBriefing } from './commute-briefing';

export type { BriefingSurface, CommuteBriefing, PlaceCheckAnswer, PlaceCheckResult, PlaceChecks };
export type PlaceSearch = { asOf: string } & StoredAnswer<{ places: PlaceMatch[] }>;

export interface BriefingService {
  commute(principal: Principal, surface: BriefingSurface): Promise<CommuteBriefing>;
  searchPlaces(keyword: string): Promise<PlaceSearch>;
  placeChecks(principal: Principal, surface?: BriefingSurface): Promise<PlaceChecks>;
  answerPlaceCheck(principal: Principal, placeId: string, answer: PlaceCheckAnswer): Promise<PlaceCheckResult>;
}

export function createBriefingService(db: Db, routes: StoredRoutes, clock: Clock): BriefingService {
  return {
    commute: (principal, surface) => readCommuteBriefing(db, routes, principal, surface, clock.now()),
    searchPlaces: async (keyword) => ({ asOf: clock.now().toISOString(), ...await routes.searchPlaces(keyword) }),
    placeChecks: (principal, surface) => readPlaceChecks(db, routes, principal, clock.now(), surface),
    answerPlaceCheck: (principal, placeId, answer) => answerPlaceCheck(db, principal, placeId, answer, clock.now()),
  };
}
