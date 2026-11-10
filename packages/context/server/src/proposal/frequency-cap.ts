// Keeps the number of questions low (design v0.1). A daily budget of two is our own judgment.
export const DAILY_PROPOSAL_LIMIT = 2;
const SEOUL_OFFSET_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;

/** Start of the current day in Seoul. */
export function seoulDayStart(now: Date) {
  return new Date(Math.floor((now.getTime() + SEOUL_OFFSET_MS) / DAY_MS) * DAY_MS - SEOUL_OFFSET_MS);
}

/** Shows only what is left of today's budget. The rest stays waiting for another day. */
export function capProposals<T>(proposals: T[], answeredToday: number): T[] {
  return proposals.slice(0, Math.max(0, DAILY_PROPOSAL_LIMIT - answeredToday));
}
