import { describe, expect, it } from 'vitest';
import { buildHistory, historyRule } from '../synthetic/realistic-history';
import { median, scoreUser, type JudgedProposal, type TruthInput } from './score-quality';

const truth = (over: Partial<TruthInput> = {}): TruthInput =>
  ({ kind: 'accumulation', placeId: 'a', firm: true, departuresAfterCut: [], visitsAfterCut: [], ...over });
const proposal = (over: Partial<JudgedProposal> = {}): JudgedProposal =>
  ({ kind: 'accumulation', placeId: 'a', firm: true, departureMin: null, nextDueAt: null, ...over });

describe('realistic history', () => {
  it('gives the same rows for the same seed and different rows for another', () => {
    expect(buildHistory('regular', 3).rows).toEqual(buildHistory('regular', 3).rows);
    expect(buildHistory('regular', 3).rows.evidence.length).not.toBe(buildHistory('regular', 4).rows.evidence.length);
  });

  it('marks every row as synthetic', () => {
    expect(buildHistory('regular', 1).rows.evidence.every((e) => e.dataOrigin === 'synthetic_seed' && e.dataMode === 'test')).toBe(true);
  });

  it('leaves events out, as a real record does', () => {
    const { rows } = buildHistory('regular', 1);
    const enters = rows.visitObservations.filter((v) => v.visitKind === 'geofence_enter').length;
    const exits = rows.visitObservations.filter((v) => v.visitKind === 'geofence_exit').length;
    expect(enters).not.toBe(exits);
  });

  it('has drive-bys shorter than a visit', () => {
    expect(buildHistory('regular', 1).passByPlaceIds).toHaveLength(1);
    expect(historyRule.passByMaxMin).toBeLessThanOrEqual(5);
  });

  it('gives a person without records nothing to learn from', () => {
    const history = buildHistory('empty', 1);
    expect(history.routines).toEqual([]);
    expect(history.rows.visitObservations).toEqual([]);
  });
});

describe('scoring', () => {
  it('counts a confident proposal for a true routine as a hit and measures its timing', () => {
    const score = scoreUser([truth({ visitsAfterCut: [new Date('2026-10-11T00:00:00Z')] })],
      [proposal({ nextDueAt: new Date('2026-10-01T00:00:00Z') })]);
    expect(score).toMatchObject({ firmRoutines: 1, hit: 1, missed: 0 });
    expect(score.dueErrorsDays).toEqual([10]);
  });

  it('tells a miss from a question', () => {
    expect(scoreUser([truth()], [])).toMatchObject({ missed: 1, hit: 0 });
    expect(scoreUser([truth()], [proposal({ firm: false })])).toMatchObject({ softened: 1, missed: 0 });
  });

  it('counts confidence where it should have asked', () => {
    expect(scoreUser([truth({ firm: false })], [proposal()])).toMatchObject({ overAsserted: 1, firmRoutines: 0 });
    expect(scoreUser([truth({ firm: false })], [proposal({ firm: false })]).overAsserted).toBe(0);
  });

  it('counts proposals for what is no routine at all', () => {
    expect(scoreUser([], [proposal()])).toMatchObject({ falseFirm: 1 });
    expect(scoreUser([], [proposal({ firm: false })])).toMatchObject({ falseAsk: 1 });
  });

  it('keeps commute and long-cycle apart for the same place', () => {
    expect(scoreUser([truth({ kind: 'commute' })], [proposal()])).toMatchObject({ missed: 1, falseFirm: 1 });
  });

  it('takes the middle value', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([])).toBeNull();
  });
});
