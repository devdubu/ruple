import { describe, expect, it } from 'vitest';
import { readAutomationSide } from './automation-reader';
import {
  type AutomationExecution, type AutomationSide, compareSides, type ContextSide, expectedReaction, type ProposalTrace, renderTrace,
} from './subject-trace';

const ROUTINE = '11111111-1111-4111-8111-111111111111';
const proposal = (extra: Partial<ProposalTrace> = {}): ProposalTrace => ({
  proposalId: 'p-1', version: 1, routineKind: 'commute', mode: 'timed', status: 'approved', confidenceLevel: 'frequent',
  placeName: '회사', explanation: '평일 07:50에 출발했어요', includesSynthetic: true, createdAt: '2026-11-10T00:00:00.000Z',
  evidence: { primary: 12, supporting: 3 },
  responses: [{ version: 1, response: 'approved', approvalState: 'succeeded', respondedAt: '2026-11-10T01:00:00.000Z' }],
  routineRef: ROUTINE, routineVersion: '1', tuning: null, ...extra,
});
const contextSide = (extra: Partial<ContextSide> = {}): ContextSide => ({
  subjectRef: 'showcase-user-01', evidence: [{ kind: 'visit', origin: 'synthetic_seed', count: 20 }], visits: 20, patterns: 2,
  proposals: [proposal()], reactions: [], outbox: [], ...extra,
});
const execution = (status: string, extra: Partial<AutomationExecution> = {}): AutomationExecution => ({
  id: `e-${Math.random()}`, routineId: ROUTINE, routineVersion: 1, dueAt: '2026-11-10T22:50:00.000Z', status,
  snoozeCount: 0, cancelReason: null, ...extra,
});
const automationSide = (executions: AutomationExecution[] = [], extra: Partial<{ status: string; version: number }> = {}): AutomationSide => ({
  reachable: true,
  routines: [{ id: ROUTINE, name: '회사 출근', status: extra.status ?? 'active', source: 'proposal', version: extra.version ?? 1,
    schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:50', tz: 'Asia/Seoul' }, nextRunAt: '2026-11-11T22:50:00.000Z' }],
  executions,
});
const reaction = (kind: string) => ({ routineRef: ROUTINE, routineVersion: '1', kind, occurredAt: '2026-11-10T23:30:00.000Z' });

describe('expectedReaction', () => {
  it('follows the reactions track B sends', () => {
    expect(expectedReaction({ status: 'succeeded', cancelReason: null })).toBe('execution_succeeded');
    expect(expectedReaction({ status: 'cancelled', cancelReason: 'user_skip' })).toBe('execution_skipped');
    expect(expectedReaction({ status: 'cancelled', cancelReason: 'routine_changed' })).toBeNull();
    expect(expectedReaction({ status: 'planned', cancelReason: null })).toBeNull();
  });
});

describe('compareSides', () => {
  it('finds nothing wrong when every finished execution came back as a reaction', () => {
    const findings = compareSides(
      contextSide({ reactions: [reaction('execution_succeeded'), reaction('execution_skipped')] }),
      automationSide([execution('succeeded'), execution('cancelled', { cancelReason: 'user_cancel' }), execution('planned')]),
    );
    expect(findings.filter((f) => f.level === 'mismatch')).toEqual([]);
    expect(findings.filter((f) => f.level === 'ok')).toHaveLength(2);
  });

  it('counts a finished execution that never reached track A', () => {
    const findings = compareSides(contextSide(), automationSide([execution('succeeded'), execution('succeeded')]));
    expect(findings).toContainEqual({ level: 'mismatch', proposalId: 'p-1', text: '실행 성공: B 실행 기록 2건, A가 받은 반응 0건.' });
  });

  it('compares snoozes and the on-off switch', () => {
    const findings = compareSides(contextSide({ reactions: [reaction('alert_snoozed')] }),
      automationSide([execution('snoozed', { snoozeCount: 2 })], { status: 'inactive' }));
    expect(findings.map((f) => f.text)).toEqual(expect.arrayContaining([
      '미루기: B 기록 2번, A가 받은 반응 1번.', 'B 루틴은 꺼져 있는데 A는 켜짐으로 압니다.',
    ]));
  });

  it('notes a routine edited in track B without calling it a mismatch', () => {
    const findings = compareSides(contextSide(), automationSide([], { version: 3 }));
    expect(findings).toEqual([expect.objectContaining({ level: 'ok', text: expect.stringContaining('버전 1, B 현재 버전 3') })]);
  });

  it('separates a deleted routine that A heard about from one it did not', () => {
    const gone: AutomationSide = { reachable: true, routines: [], executions: [] };
    expect(compareSides(contextSide({ reactions: [reaction('routine_deleted')] }), gone)[0]?.level).toBe('ok');
    expect(compareSides(contextSide(), gone)[0]?.level).toBe('mismatch');
  });

  it('reports approvals still on their way and ones that failed', () => {
    const pending = proposal({ routineRef: null, routineVersion: null,
      responses: [{ version: 1, response: 'approved', approvalState: 'pending', respondedAt: '2026-11-10T01:00:00.000Z' }] });
    const failed = proposal({ proposalId: 'p-2', routineRef: null, routineVersion: null,
      responses: [{ version: 1, response: 'approved', approvalState: 'failed', respondedAt: '2026-11-10T01:00:00.000Z' }] });
    const findings = compareSides(contextSide({ proposals: [pending, failed],
      outbox: [{ eventType: 'routine_approval_requested', aggregateRef: 'x', status: 'dead', attempts: 8, lastError: '400 INVALID' }] }),
    { reachable: true, routines: [], executions: [] });
    expect(findings.map((f) => f.level)).toEqual(['waiting', 'mismatch', 'mismatch']);
  });

  it('flags a proposal routine in track B that track A does not know', () => {
    const findings = compareSides(contextSide({ proposals: [] }), automationSide());
    expect(findings).toEqual([expect.objectContaining({ level: 'mismatch', proposalId: null })]);
  });

  it('checks only track A when track B could not be read', () => {
    expect(compareSides(contextSide(), { reachable: false, reason: 'no answer' })).toEqual([]);
  });
});

describe('renderTrace', () => {
  it('lays out each proposal from evidence to reactions in Korean', () => {
    const a = contextSide({ reactions: [reaction('execution_succeeded')] });
    const b = automationSide([execution('succeeded')]);
    const text = renderTrace(a, b, compareSides(a, b), new Date('2026-11-11T02:00:00.000Z'));
    expect(text).toContain('# A·B 흐름 대조: showcase-user-01');
    expect(text).toContain('### 2.1 출근 · 회사 (시각 추천)');
    expect(text).toContain('| B 루틴 | 회사 출근, 켜짐, 버전 1, 매주 월·화·수·목·금 07:50, 다음 2026-11-11T22:50:00.000Z |');
    expect(text).toContain('| B 실행 | 성공 1 |');
    expect(text).toContain('| A가 받은 반응 | 실행 성공 1 |');
    expect(text).toContain('어긋남 0건');
    expect(text).toContain('| 방문 관측 | 합성 | 20 |');
    expect(text).toContain('확신 자주');
  });

  it('says when track B was not read', () => {
    const text = renderTrace(contextSide(), { reachable: false, reason: 'CONTEXT_AUTOMATION_URL 없음' }, [], new Date(0));
    expect(text).toContain('연결 안 됨(CONTEXT_AUTOMATION_URL 없음)');
    expect(text).toContain('| B 루틴 | B를 읽지 못함 |');
  });
});

describe('readAutomationSide', () => {
  it('reads routines, today and every past page, and keeps each execution once', async () => {
    const calls: string[] = [];
    const answers: Record<string, unknown> = {
      '/api/v1/routines': { items: (automationSide() as Extract<AutomationSide, { reachable: true }>).routines },
      '/api/v1/executions?view=today': { items: [{ ...execution('planned'), id: 'e-1' }] },
      '/api/v1/executions?view=past&limit=50': { items: [{ ...execution('succeeded'), id: 'e-2' }], nextCursor: 'c1' },
      '/api/v1/executions?view=past&limit=50&cursor=c1': { items: [{ ...execution('succeeded'), id: 'e-2' }, { ...execution('expired'), id: 'e-3' }], nextCursor: null },
    };
    const fetchFn = (async (url: URL, init?: RequestInit) => {
      const key = `${url.pathname}${url.search}`;
      calls.push(`${key} ${(init?.headers as Record<string, string>).authorization ?? ''}`);
      return new Response(JSON.stringify(answers[key]), { status: 200 });
    }) as unknown as typeof fetch;
    const side = await readAutomationSide('http://127.0.0.1:3002', fetchFn, 'secret');
    expect(side.reachable && side.executions.map((e) => e.id)).toEqual(['e-1', 'e-2', 'e-3']);
    expect(side.reachable && side.routines[0]?.name).toBe('회사 출근');
    expect(calls.every((c) => c.endsWith('Bearer secret'))).toBe(true);
  });

  it('reports track B as unreachable instead of failing', async () => {
    const fetchFn = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch;
    expect(await readAutomationSide('http://127.0.0.1:3002', fetchFn)).toEqual({ reachable: false, reason: '/api/v1/routines answered 401' });
  });
});
