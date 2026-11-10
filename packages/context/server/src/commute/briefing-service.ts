// What the HTTP layer needs for the commute briefing and place search. Both are read-only.
import type { StoredAnswer, StoredRoutes } from '../external/stored-routes';
import type { PlaceMatch } from '../external/tmap-client';
import type { Clock, Db, Principal } from '../runtime-types';
import { readCommuteBriefing, type BriefingSurface, type CommuteBriefing } from './commute-briefing';

export type { BriefingSurface, CommuteBriefing };
export type PlaceSearch = { asOf: string } & StoredAnswer<{ places: PlaceMatch[] }>;

export interface BriefingService {
  commute(principal: Principal, surface: BriefingSurface): Promise<CommuteBriefing>;
  searchPlaces(keyword: string): Promise<PlaceSearch>;
}

export function createBriefingService(db: Db, routes: StoredRoutes, clock: Clock): BriefingService {
  return {
    commute: (principal, surface) => readCommuteBriefing(db, routes, principal, surface, clock.now()),
    searchPlaces: async (keyword) => ({ asOf: clock.now().toISOString(), ...await routes.searchPlaces(keyword) }),
  };
}
