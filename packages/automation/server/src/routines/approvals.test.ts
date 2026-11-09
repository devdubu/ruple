import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RoutineError } from './errors';
import { parseApprovalRequest, toCreateInput } from './approvals';

// 트랙 A 등록 요청의 해석. 예시는 계약 초안 automation-routines의 approval-* 예시(트랙 A가 로컬 DB에서 실제로 만든 본문)를 그대로 씁니다.
const examples = JSON.parse(readFileSync(new URL('../../../../../contracts/drafts/automation-routines/examples.json', import.meta.url), 'utf8')) as {
  valid: { name: string; value: unknown }[]; invalid: { name: string; value: unknown }[];
};
const example = (name: string) => structuredClone((examples.valid.find((e) => e.name === name) ?? examples.invalid.find((e) => e.name === name))!.value) as Record<string, unknown>;
const failure = (work: () => unknown) => {
  try { work(); } catch (error) { return error instanceof RoutineError ? `${error.code}: ${error.message}` : error; }
  throw new Error('expected failure');
};

describe('track A approval requests', () => {
  it('maps a commute approval to a weekly navigation routine with the place copied', () => {
    const input = toCreateInput(parseApprovalRequest(example('approve-commute-request')));
    expect(input).toMatchObject({
      commandRef: 'approval:a624eb6b-f882-4c27-a477-f93afad87d42', kind: 'movement', source: 'proposal', approvedFrom: null, userEdited: false,
      proposalRef: 'f2275c27-efda-5c8a-a960-d531fadf7a7f', proposalVersion: 1,
      target: { placeId: '4a04cf72-c86c-5d9c-af7b-9f574659fead', poiId: 'synthetic-poi-office', name: '합성 회사(42dot 판교)', address: '수정구 시흥동', latitude: 37.4129, longitude: 127.0938 },
      schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '08:05', tz: 'Asia/Seoul' }, action: { type: 'navigate' },
    });
    expect(input.conditions).toMatchObject({ approval: { responseId: 'a624eb6b-f882-4c27-a477-f93afad87d42', response: 'approved', mode: 'timed' }, condition: { kind: 'commute' } });
  });

  it('maps an accumulation approval to a notify routine repeating from the last visit', () => {
    const input = toCreateInput(parseApprovalRequest(example('approve-accumulation-request')));
    // 마지막 방문 2026-08-01T05:10Z = 서울 14:10. 35일마다 그 시각에.
    expect(input).toMatchObject({
      kind: 'movement', action: { type: 'notify' }, target: { poiId: 'synthetic-poi-carwash', name: '합성 세차장' },
      schedule: { type: 'interval', every: { days: 35 }, anchor: '2026-08-01', time: '14:10', tz: 'Asia/Seoul' },
    });
  });

  it('rejects an accumulation approval whose nextDueAt is not the last visit plus the interval', () => {
    const request = example('approve-accumulation-request');
    (request.condition as Record<string, unknown>).nextDueAt = '2026-09-06T05:10:00.000Z';
    expect(failure(() => toCreateInput(parseApprovalRequest(request)))).toMatch(/^invalid: condition.nextDueAt/);
  });

  it('maps a maintenance approval to a state routine due once at the time track A decided', () => {
    const input = toCreateInput(parseApprovalRequest(example('approve-maintenance-request')));
    expect(input).toMatchObject({
      kind: 'state', target: { subject: 'engine_oil' }, action: { type: 'notify' }, schedule: { type: 'once', at: '2027-05-09T01:20:00.000Z' }, name: '엔진오일 정비 알림',
    });
  });

  it('accepts a modified approval and marks the routine as user edited', () => {
    const request = example('approve-accumulation-request');
    (request.proposal as Record<string, unknown>).response = 'approved_modified';
    expect(toCreateInput(parseApprovalRequest(request)).userEdited).toBe(true);
  });

  it('refuses track A judgment details, unknown fields and kind mismatches', () => {
    expect(failure(() => parseApprovalRequest(example('approval-with-internal-judgment-detail')))).toBe('invalid: condition.dailyKm is not part of the request');
    expect(failure(() => parseApprovalRequest(example('approval-without-schema')))).toBe('invalid: request.schema is required');
    const mismatch = example('approve-commute-request');
    (mismatch.proposal as Record<string, unknown>).routineKind = 'accumulation';
    expect(failure(() => parseApprovalRequest(mismatch))).toBe('invalid: condition.kind must match proposal.routineKind');
    const noPlace = example('approve-commute-request');
    noPlace.place = null;
    expect(failure(() => parseApprovalRequest(noPlace))).toBe('invalid: place is required for this routine kind');
    const badDay = example('approve-commute-request');
    (badDay.condition as Record<string, unknown>).weekdays = [0, 1];
    expect(failure(() => parseApprovalRequest(badDay))).toMatch(/weekdays/);
  });

  it('refuses navigation to a place without a navigation POI but allows it for reminders', () => {
    const commute = example('approve-commute-request');
    (commute.place as Record<string, unknown>).poiId = null;
    expect(failure(() => toCreateInput(parseApprovalRequest(commute)))).toBe('invalid: place.poiId is required for navigation');
    const visit = example('approve-accumulation-request');
    (visit.place as Record<string, unknown>).poiId = null;
    expect(toCreateInput(parseApprovalRequest(visit)).target).toMatchObject({ poiId: null, name: '합성 세차장' });
  });
});
