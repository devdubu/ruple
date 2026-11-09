import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RoutineError } from './errors';
import { baselineSchedule, parseBaselineUpdate } from './baselines';
import type { RoutineVersionRecord } from './types';

// 트랙 A 기준점 갱신 사건의 해석과 일정 변환. 예시는 계약 초안 automation-routines의 baseline-* 예시를 씁니다.
const examples = JSON.parse(readFileSync(new URL('../../../../../contracts/drafts/automation-routines/examples.json', import.meta.url), 'utf8')) as {
  valid: { name: string; value: unknown }[]; invalid: { name: string; value: unknown }[];
};
const example = (name: string) => structuredClone([...examples.valid, ...examples.invalid].find((e) => e.name === name)!.value) as Record<string, unknown>;
const failure = (work: () => unknown) => {
  try { work(); } catch (error) { return error instanceof RoutineError ? `${error.code}: ${error.message}` : error; }
  throw new Error('expected failure');
};
const carwash: RoutineVersionRecord = {
  routineId: '2f0c6a4e-8d0b-4c1e-9f5a-6b7c8d9e0f11', version: 1, conditions: null, action: { type: 'notify' }, approvedAt: new Date(), approvedFrom: null,
  userEdited: false, changeNote: null, commandRef: 'approval:1ff429e1-f3b4-41c9-bcdc-1b975cca5ee3',
  target: { placeId: '1e36f671-3abb-5efd-9eaf-380f2fb69813', poiId: 'synthetic-poi-carwash', name: '합성 세차장', address: '분당구 정자동' },
  schedule: { type: 'interval', every: { days: 35 }, anchor: '2026-08-01', time: '14:10', tz: 'Asia/Seoul' },
};
const engineOil: RoutineVersionRecord = { ...carwash, target: { subject: 'engine_oil' }, schedule: { type: 'once', at: '2027-05-09T01:20:00.000Z' } };

describe('track A baseline updates', () => {
  it('parses the event and reads the routine version as an integer', () => {
    const event = parseBaselineUpdate(example('baseline-visit-event'));
    expect(event).toMatchObject({ routineVersion: 1, item: 'visit', thresholdDays: 35, thresholdKm: null, nextDueAt: '2026-12-19T02:00:00.000Z' });
    expect(failure(() => parseBaselineUpdate(example('baseline-without-threshold')))).toBe('invalid: thresholdDays or thresholdKm is required');
    expect(failure(() => parseBaselineUpdate(example('baseline-with-unknown-reason')))).toBe('invalid: reason is out of range');
    expect(failure(() => parseBaselineUpdate({ ...example('baseline-visit-event'), routineVersion: 1 }))).toMatch(/routineVersion/);
    expect(failure(() => parseBaselineUpdate({ ...example('baseline-visit-event'), visitId: 'x' }))).toBe('invalid: event.visitId is not part of the event');
  });

  it('moves a visit routine to repeat from the new baseline visit in the routine time zone', () => {
    const event = parseBaselineUpdate(example('baseline-visit-event'));
    // 2026-11-14T02:00Z = 서울 11:00. 35일 뒤 12-19 11:00 = nextDueAt
    expect(baselineSchedule(carwash, event)).toEqual({ type: 'interval', every: { days: 35 }, anchor: '2026-11-14', time: '11:00', tz: 'Asia/Seoul' });
    expect(failure(() => baselineSchedule(carwash, { ...event, nextDueAt: '2026-12-20T02:00:00.000Z' }))).toMatch(/^invalid: nextDueAt/);
    expect(failure(() => baselineSchedule(carwash, { ...event, placeId: '7bde3b94-654a-5239-8419-c6d11226560c' }))).toBe('state_conflict: routine is for another place');
    expect(failure(() => baselineSchedule(carwash, { ...event, thresholdDays: null, thresholdKm: 100 }))).toMatch(/thresholdDays/);
  });

  it('moves a maintenance routine to the next time track A decided, or to no timed schedule when unknown', () => {
    const event = parseBaselineUpdate(example('baseline-engine-oil-event'));
    expect(baselineSchedule(engineOil, event)).toEqual({ type: 'once', at: '2027-11-10T01:00:00.000Z' });
    expect(baselineSchedule(engineOil, { ...event, nextDueAt: null })).toEqual({ type: 'state', when: { item: 'engine_oil', baselineAt: '2026-11-10T01:00:00.000Z' } });
    expect(failure(() => baselineSchedule(carwash, event))).toBe('state_conflict: routine is for another item');
    expect(failure(() => baselineSchedule(engineOil, { ...event, item: 'tire' }))).toBe('invalid: item tire is not supported yet');
  });
});
