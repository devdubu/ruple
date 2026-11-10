// When an approved routine no longer matches what the user does, and what to suggest instead. Pure functions.
// Rules are our own judgment. Measured on simulated habits (quality/convergence.ts, 2026-11-11): a looser band asked
// every erratic user a wrong question at some point; this one follows a changed habit in about 8 working days.

export const adjustmentRule = {
  /** Only the latest departures after approval count, so a change of habit shows up quickly. */
  recentDepartures: 10,
  minDepartures: 7,
  /** Below this, the approved time is still good enough. */
  driftMin: 20,
  /** Most departures must agree on the new time, or there is nothing clear to suggest. */
  bandMin: 20,
  bandRatio: 0.9,
  roundMin: 5,
  minIntervals: 2,
  recentIntervals: 4,
  intervalTolerance: 0.25,
  minIntervalDays: 14,
  maxIntervalDays: 365,
  /** Repeated skips say the reminder comes too often; this much longer is what is offered. */
  stretch: 1.5,
} as const;

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** Departures are minutes of the day, oldest first, all after the approval. */
export function commuteDrift(departures: number[], approvedMin: number) {
  const { recentDepartures, minDepartures, driftMin, bandMin, bandRatio, roundMin } = adjustmentRule;
  const recent = departures.slice(-recentDepartures);
  if (recent.length < minDepartures) return null;
  const center = median(recent);
  if (Math.abs(center - approvedMin) < driftMin) return null;
  if (recent.filter((d) => Math.abs(d - center) <= bandMin).length / recent.length < bandRatio) return null;
  return { departureMin: Math.round(center / roundMin) * roundMin, observedDays: recent.length };
}

/** Intervals are days between visits, oldest first, each ending after the approval. */
export function intervalDrift(intervals: number[], approvedDays: number) {
  const { minIntervals, recentIntervals, intervalTolerance, minIntervalDays, maxIntervalDays } = adjustmentRule;
  const recent = intervals.slice(-recentIntervals);
  if (recent.length < minIntervals) return null;
  const longer = recent.every((d) => d > approvedDays * (1 + intervalTolerance));
  const shorter = recent.every((d) => d < approvedDays * (1 - intervalTolerance));
  if (!longer && !shorter) return null;
  const intervalDays = Math.round(median(recent));
  return intervalDays >= minIntervalDays && intervalDays <= maxIntervalDays ? { intervalDays, observed: recent.length } : null;
}

/** The longer interval to offer after repeated skips, or null when it is already the longest allowed. */
export function stretchedInterval(days: number) {
  const next = Math.min(Math.round(days * adjustmentRule.stretch), adjustmentRule.maxIntervalDays);
  return next > days ? next : null;
}
