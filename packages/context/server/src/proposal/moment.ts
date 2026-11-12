// When a card is worth showing (2026-11-12). Pure functions.
// - In the car, nothing is shown while it moves. The car's gear tells it: the vehicle collector sends every gear
//   change and the emulator delivered them within 0.25 s (Share/raw/emulator-2026-11-02/vehicle). The driving
//   restriction state (UXR) is not checked yet, so the gear stands in for it.
// - Parked, the card about a place the user has just been to comes first: that visit is fresh in mind.
// - On the phone, a commute card is held back in the hour around its own departure time, when the user is getting
//   ready or on the way.
// - In the car with no gear reading at all, or a park gear not confirmed within `gearFreshMin`, proposals behave as
//   before (one card) and place questions stay hidden. An unconfirmed moving gear still hides everything.
//   What to do without a driving state is a project lead decision (application architecture, UXR policy 🚧).
// The numbers are our own judgment.
export type Surface = 'phone' | 'car';
export type Motion = 'parked' | 'moving' | 'unknown';

export const momentRule = {
  /** A visit that started or ended this recently counts as just made. */
  justVisitedHours: 3,
  /** Minutes either side of a commute card's departure time when the phone holds it back. */
  commuteQuietMin: 60,
  /**
   * A park gear not confirmed this recently is unknown. The collector reads the gear every minute and sends it even
   * when unchanged, so a stopped collector (a last "parked" that may no longer hold) shows up within three minutes.
   * An old moving gear stays moving: staleness never makes a car look parked.
   */
  gearFreshMin: 3,
} as const;

const SEOUL_OFFSET_MS = 9 * 3_600_000;

/** Parked only on a park gear; a missing or failed reading is unknown. */
export function motionOf(gear: string | null | undefined): Motion {
  if (!gear) return 'unknown';
  return gear === 'GEAR_PARK' ? 'parked' : 'moving';
}

export interface MomentContext {
  surface: Surface;
  motion: Motion;
  now: Date;
  /** Places with a visit that started or ended within `justVisitedHours`. */
  justVisited: ReadonlySet<string>;
}

/** What the moment rules read from a card. `departure` and `weekdays` are a commute card's. */
export interface MomentCard { routineKind: string; placeId: string | null; departure?: string | null; weekdays?: number[] }

function nearOwnDeparture(card: MomentCard, now: Date) {
  const match = /^(\d{2}):(\d{2})$/.exec(card.departure ?? '');
  if (!match) return false;
  const local = new Date(now.getTime() + SEOUL_OFFSET_MS);
  const isoWeekday = local.getUTCDay() || 7;
  if (!(card.weekdays ?? []).includes(isoWeekday)) return false;
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  return Math.abs(minutes - (Number(match[1]) * 60 + Number(match[2]))) <= momentRule.commuteQuietMin;
}

/** Whether this card may be shown at this moment. */
export function showsNow(card: MomentCard, context: MomentContext): boolean {
  if (context.surface === 'car' && context.motion === 'moving') return false;
  if (context.surface === 'phone' && card.routineKind === 'commute' && nearOwnDeparture(card, context.now)) return false;
  return true;
}

/** Keeps the cards that may be shown now; when parked in the car, the place just visited goes first. */
export function forMoment<T extends MomentCard>(cards: T[], context: MomentContext): T[] {
  const shown = cards.filter((card) => showsNow(card, context));
  if (context.surface !== 'car' || context.motion !== 'parked') return shown;
  const fresh = (card: T) => (card.placeId !== null && context.justVisited.has(card.placeId) ? 0 : 1);
  // A stable sort keeps the priority order (frequency-cap.ts byPriority) inside each group.
  return [...shown].sort((a, b) => fresh(a) - fresh(b));
}

/** Place questions only when the car is known to be parked, and always on the phone. */
export const asksPlacesNow = (surface: Surface, motion: Motion) => surface === 'phone' || motion === 'parked';
