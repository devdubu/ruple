// One user's flow across track A and track B, side by side: what A stored and proposed, what B registered and ran,
// and what B reported back. Development aid for checking the two tracks against each other with data; it reads A's
// own database and B's public API only, and changes nothing.
import { and, asc, eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Db } from '../runtime-types';

export interface ProposalTrace {
  proposalId: string;
  version: number;
  routineKind: string;
  mode: string;
  status: string;
  confidenceLevel: string | null;
  placeName: string | null;
  explanation: string | null;
  includesSynthetic: boolean;
  createdAt: string;
  evidence: { primary: number; supporting: number };
  responses: { version: number; response: string; approvalState: string | null; respondedAt: string }[];
  /** Latest routine track B registered for any version of this proposal. */
  routineRef: string | null;
  routineVersion: string | null;
  tuning: { blocked: boolean; suppressedUntil: string | null; reason: string | null; adjustment: string | null;
    skipStreak: number; snoozeCount: number } | null;
}

export interface ContextSide {
  subjectRef: string;
  evidence: { kind: string; origin: string; count: number }[];
  visits: number;
  patterns: number;
  proposals: ProposalTrace[];
  reactions: { routineRef: string; routineVersion: string | null; kind: string; occurredAt: string | null }[];
  outbox: { eventType: string; aggregateRef: string; status: string; attempts: number; lastError: string | null }[];
}

export interface AutomationRoutine {
  id: string; name: string; status: string; source: string; version: number;
  schedule: Record<string, unknown>; nextRunAt: string | null;
}
export interface AutomationExecution {
  id: string; routineId: string; routineVersion: number; dueAt: string; status: string;
  snoozeCount: number; cancelReason: string | null;
}
export type AutomationSide =
  | { reachable: true; routines: AutomationRoutine[]; executions: AutomationExecution[] }
  | { reachable: false; reason: string };

export type Finding = { level: 'mismatch' | 'waiting' | 'ok'; proposalId: string | null; text: string };

const iso = (value: Date | null) => (value ? value.toISOString() : null);

/** Reads everything track A keeps about one user. Synthetic and real rows are read alike and marked. */
export async function readContextSide(db: Db, subjectRef: string): Promise<ContextSide> {
  const evidence = await db.select({
    kind: schema.evidence.kind, origin: schema.evidence.dataOrigin, count: sql<number>`count(*)::int`,
  }).from(schema.evidence).where(eq(schema.evidence.subjectRef, subjectRef))
    .groupBy(schema.evidence.kind, schema.evidence.dataOrigin).orderBy(schema.evidence.kind, schema.evidence.dataOrigin);
  const [visits] = await db.select({ count: sql<number>`count(*)::int` }).from(schema.placeVisit)
    .where(eq(schema.placeVisit.subjectRef, subjectRef));
  const [patterns] = await db.select({ count: sql<number>`count(*)::int` }).from(schema.personalPattern)
    .where(eq(schema.personalPattern.subjectRef, subjectRef));

  const rows = await db.select({ proposal: schema.routineProposal, placeName: schema.place.name })
    .from(schema.routineProposal).leftJoin(schema.place, eq(schema.place.id, schema.routineProposal.placeId))
    .where(eq(schema.routineProposal.subjectRef, subjectRef))
    .orderBy(asc(schema.routineProposal.createdAt), asc(schema.routineProposal.version));
  const evidenceCounts = await db.select({
    proposalId: schema.proposalEvidence.proposalId, version: schema.proposalEvidence.version,
    role: schema.proposalEvidence.role, count: sql<number>`count(*)::int`,
  }).from(schema.proposalEvidence).innerJoin(schema.routineProposal, and(
    eq(schema.routineProposal.proposalId, schema.proposalEvidence.proposalId),
    eq(schema.routineProposal.version, schema.proposalEvidence.version)))
    .where(eq(schema.routineProposal.subjectRef, subjectRef))
    .groupBy(schema.proposalEvidence.proposalId, schema.proposalEvidence.version, schema.proposalEvidence.role);
  const responses = await db.select().from(schema.proposalResponse)
    .where(eq(schema.proposalResponse.subjectRef, subjectRef)).orderBy(asc(schema.proposalResponse.respondedAt));
  const tunings = await db.select().from(schema.routineTuning).where(eq(schema.routineTuning.subjectRef, subjectRef));

  const latest = new Map<string, ProposalTrace>();
  for (const { proposal: p, placeName } of rows) {
    const previous = latest.get(p.proposalId);
    const counts = evidenceCounts.filter((e) => e.proposalId === p.proposalId && e.version === p.version);
    const tuning = tunings.find((t) => t.proposalId === p.proposalId);
    latest.set(p.proposalId, {
      proposalId: p.proposalId, version: p.version, routineKind: p.routineKind, mode: p.mode, status: p.status,
      confidenceLevel: p.confidenceLevel, placeName, explanation: p.explanation, includesSynthetic: p.includesSynthetic,
      createdAt: p.createdAt.toISOString(),
      evidence: {
        primary: counts.find((c) => c.role === 'primary')?.count ?? 0,
        supporting: counts.find((c) => c.role === 'supporting')?.count ?? 0,
      },
      responses: responses.filter((r) => r.proposalId === p.proposalId).map((r) => ({
        version: r.version, response: r.response, approvalState: r.approvalState, respondedAt: r.respondedAt.toISOString(),
      })),
      // An adjusted version keeps pointing at the routine its earlier version created.
      routineRef: p.approvedRoutineRef ?? previous?.routineRef ?? null,
      routineVersion: p.approvedRoutineRef ? p.approvedRoutineVersion : previous?.routineVersion ?? null,
      tuning: tuning ? {
        blocked: tuning.blocked, suppressedUntil: iso(tuning.suppressedUntil), reason: tuning.reason,
        adjustment: tuning.adjustment, skipStreak: tuning.skipStreak, snoozeCount: tuning.snoozeCount,
      } : null,
    });
  }

  const reactions = await db.select({
    routineRef: schema.userFeedback.targetRef, routineVersion: schema.userFeedback.targetVersion,
    kind: schema.userFeedback.feedbackKind, occurredAt: schema.evidence.observedAt,
  }).from(schema.userFeedback).innerJoin(schema.evidence, eq(schema.evidence.id, schema.userFeedback.evidenceId))
    .where(and(eq(schema.evidence.subjectRef, subjectRef), eq(schema.userFeedback.targetKind, 'routine')))
    .orderBy(asc(schema.evidence.observedAt));
  const outbox = await db.select({
    eventType: schema.outboxEvent.eventType, aggregateRef: schema.outboxEvent.aggregateRef, status: schema.outboxEvent.status,
    attempts: schema.outboxEvent.attempts, lastError: schema.outboxEvent.lastError,
  }).from(schema.outboxEvent).where(eq(schema.outboxEvent.subjectRef, subjectRef)).orderBy(asc(schema.outboxEvent.createdAt));

  return {
    subjectRef, evidence, visits: visits?.count ?? 0, patterns: patterns?.count ?? 0, proposals: [...latest.values()],
    reactions: reactions.map((r) => ({ ...r, occurredAt: iso(r.occurredAt) })), outbox,
  };
}

/** Which reaction track B sends for an execution that ended this way (B's outbox/reactions.ts, 53cc215). */
export function expectedReaction(execution: Pick<AutomationExecution, 'status' | 'cancelReason'>): string | null {
  switch (execution.status) {
    case 'succeeded': return 'execution_succeeded';
    case 'failed': return 'execution_failed';
    case 'unconfirmed': return 'execution_unconfirmed';
    case 'expired': return 'execution_expired';
    case 'cancelled':
      return execution.cancelReason === 'user_skip' || execution.cancelReason === 'user_cancel' ? 'execution_skipped' : null;
    default: return null;
  }
}

const countBy = <T>(items: T[], key: (item: T) => string | null) => {
  const counts = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return counts;
};

/** Points where the two tracks disagree, are still on their way, or line up. */
export function compareSides(a: ContextSide, b: AutomationSide): Finding[] {
  const findings: Finding[] = [];
  const add = (level: Finding['level'], proposalId: string | null, text: string) => findings.push({ level, proposalId, text });

  for (const p of a.proposals) {
    const approval = [...p.responses].reverse().find((r) => r.response === 'approved' || r.response === 'approved_modified');
    if (!approval) continue;
    if (approval.approvalState === 'pending') add('waiting', p.proposalId, 'A가 승인을 받았고 B 등록을 기다리는 중입니다.');
    else if (approval.approvalState !== 'succeeded') {
      add('mismatch', p.proposalId, `승인이 B에 등록되지 않았습니다(상태: ${approval.approvalState ?? '없음'}).`);
    }
    if (!p.routineRef) {
      if (approval.approvalState === 'succeeded') add('mismatch', p.proposalId, 'B가 등록했다고 답했지만 A에 루틴 번호가 없습니다.');
      continue;
    }
    if (!b.reachable) continue;
    const reactions = a.reactions.filter((r) => r.routineRef === p.routineRef);
    const routine = b.routines.find((r) => r.id === p.routineRef);
    if (!routine) {
      if (reactions.some((r) => r.kind === 'routine_deleted')) add('ok', p.proposalId, 'B에서 삭제된 루틴이고, A도 삭제 반응을 받았습니다.');
      else add('mismatch', p.proposalId, 'A가 아는 루틴이 B 목록에 없습니다. 삭제 반응도 받지 못했습니다.');
      continue;
    }
    if (p.routineVersion !== null && p.routineVersion !== String(routine.version)) {
      add('ok', p.proposalId, `B 루틴이 바뀌었습니다(A가 아는 버전 ${p.routineVersion}, B 현재 버전 ${routine.version}). 사용자가 B에서 직접 고친 내용은 A에 알려지지 않습니다.`);
    }
    const lastSwitch = [...reactions].reverse().find((r) => r.kind === 'routine_disabled' || r.kind === 'routine_enabled');
    const aThinksOff = lastSwitch?.kind === 'routine_disabled';
    if ((routine.status === 'inactive') !== aThinksOff) {
      add('mismatch', p.proposalId, `B 루틴은 ${routine.status === 'inactive' ? '꺼져' : '켜져'} 있는데 A는 ${aThinksOff ? '꺼짐' : '켜짐'}으로 압니다.`);
    }

    const executions = b.executions.filter((e) => e.routineId === routine.id);
    const expected = countBy(executions, expectedReaction);
    const received = countBy(reactions.filter((r) => r.kind.startsWith('execution_')), (r) => r.kind);
    for (const kind of new Set([...expected.keys(), ...received.keys()])) {
      const sent = expected.get(kind) ?? 0;
      const got = received.get(kind) ?? 0;
      if (sent === got) add('ok', p.proposalId, `${reactionLabel(kind)} ${sent}건: B 실행 기록과 A가 받은 반응이 같습니다.`);
      else add('mismatch', p.proposalId, `${reactionLabel(kind)}: B 실행 기록 ${sent}건, A가 받은 반응 ${got}건.`);
    }
    const snoozedInB = executions.reduce((sum, e) => sum + e.snoozeCount, 0);
    const snoozedInA = reactions.filter((r) => r.kind === 'alert_snoozed').length;
    if (snoozedInB !== snoozedInA) add('mismatch', p.proposalId, `미루기: B 기록 ${snoozedInB}번, A가 받은 반응 ${snoozedInA}번.`);
  }

  if (b.reachable) {
    const known = new Set(a.proposals.map((p) => p.routineRef).filter((r): r is string => r !== null));
    for (const routine of b.routines.filter((r) => r.source === 'proposal' && !known.has(r.id))) {
      add('mismatch', null, `B의 "${routine.name}" 루틴은 추천에서 왔다고 되어 있지만 A의 추천과 이어지지 않습니다.`);
    }
  }
  for (const event of a.outbox) {
    if (event.status === 'pending' || event.status === 'sending') add('waiting', null, `${outboxLabel(event.eventType)}을 B에 보내는 중입니다(시도 ${event.attempts}번).`);
    if (event.status === 'failed' || event.status === 'dead') {
      add('mismatch', null, `${outboxLabel(event.eventType)}을 B에 보내지 못했습니다(${event.status}, ${event.lastError ?? '이유 없음'}).`);
    }
  }
  return findings;
}

const EVIDENCE: Record<string, string> = {
  bookmark_list: '즐겨찾기 목록', recent_destination_list: '최근 목적지 목록', current_destination: '현재 목적지', visit: '방문 관측',
  vehicle_state: '차량 값', user_declaration: '사용자 답변', user_feedback: '사용자·실행 반응',
};
const ORIGIN: Record<string, string> = {
  synthetic_seed: '합성', emulator_live: '에뮬레이터 실측', vehicle_live: '실차', user_input: '사용자 입력', external_api: '외부 API',
};
const CONFIDENCE: Record<string, string> = { frequent: '자주', sometimes: '가끔' };
const KIND: Record<string, string> = { commute: '출근', accumulation: '반복 방문', maintenance: '정비' };
const MODE: Record<string, string> = {
  timed: '시각 추천', confirm: '확인 질문', ask: '간격 질문', propose: '간격 추천', adjust: '조정 추천',
};
const STATUS: Record<string, string> = {
  proposed: '추천 중', approved: '승인됨', rejected: '거절됨', superseded: '새 버전으로 바뀜', withdrawn: '거둬들임',
};
const RESPONSE: Record<string, string> = {
  approved: '승인', approved_modified: '고쳐서 승인', rejected: '다시 보지 않기', postponed: '이번엔 넘김',
};
const EXECUTION: Record<string, string> = {
  planned: '예정', due: '예정', snoozed: '미룸', requested: '차량 전달 대기', accepted: '차량 접수', in_progress: '길안내 중',
  succeeded: '성공', failed: '실패', unconfirmed: '보고 없음', cancelled: '취소', expired: '만료',
};
const REACTION: Record<string, string> = {
  routine_deleted: '루틴 삭제', routine_disabled: '루틴 끔', routine_enabled: '루틴 켬', execution_skipped: '건너뜀',
  alert_snoozed: '미룸', execution_succeeded: '실행 성공', execution_failed: '실행 실패',
  execution_unconfirmed: '실행 보고 없음', execution_expired: '실행 만료',
};
const reactionLabel = (kind: string) => REACTION[kind] ?? kind;
const outboxLabel = (type: string) => ({
  routine_approval_requested: '승인 등록 요청', baseline_updated: '기준점 갱신', routine_adjustment_requested: '루틴 조정 요청',
} as Record<string, string>)[type] ?? type;
const label = (table: Record<string, string>, value: string | null) => (value === null ? '-' : table[value] ?? value);
const cell = (value: string) => value.replaceAll('|', '\\|').replaceAll('\n', ' ');

function schedule(value: Record<string, unknown>): string {
  if (value.type === 'weekly' && Array.isArray(value.days)) {
    const names = ['', '월', '화', '수', '목', '금', '토', '일'];
    return `매주 ${value.days.map((d) => names[Number(d)] ?? d).join('·')} ${String(value.time)}`;
  }
  if (value.type === 'interval' && value.every && typeof value.every === 'object') {
    const every = value.every as { months?: number; days?: number };
    const span = [every.months ? `${every.months}개월` : '', every.days ? `${every.days}일` : ''].filter(Boolean).join(' ');
    return `${span}마다 ${String(value.time)}(기준 ${String(value.anchor)})`;
  }
  if (value.type === 'once') return `한 번 ${String(value.at)}`;
  if (value.type === 'state') return '차량 상태 조건';
  return String(value.type ?? '알 수 없음');
}

/** Markdown for people: the lead and the other track read it, so values are labelled in Korean. */
export function renderTrace(a: ContextSide, b: AutomationSide, findings: Finding[], generatedAt: Date): string {
  const mismatches = findings.filter((f) => f.level === 'mismatch').length;
  const waiting = findings.filter((f) => f.level === 'waiting').length;
  const lines: string[] = [
    `# A·B 흐름 대조: ${a.subjectRef}`,
    '',
    `- 만든 시각: ${generatedAt.toISOString()}`,
    `- 트랙 B: ${b.reachable ? `루틴 ${b.routines.length}개, 실행 기록 ${b.executions.length}건` : `연결 안 됨(${b.reason})`}`,
    `- 대조 결과: 어긋남 ${mismatches}건, 진행 중 ${waiting}건${b.reachable ? '' : '. B를 읽지 못해 A 쪽만 점검했습니다'}`,
    '',
    '## 1. 트랙 A가 쌓은 근거',
    '',
    '| 종류 | 출처 | 건수 |',
    '|---|---|---|',
    ...a.evidence.map((e) => `| ${label(EVIDENCE, e.kind)} | ${label(ORIGIN, e.origin)} | ${e.count} |`),
    '',
    `방문으로 판정한 기록 ${a.visits}건, 개인 패턴 ${a.patterns}개입니다.`,
    '',
    '## 2. 추천별 흐름',
  ];
  if (a.proposals.length === 0) lines.push('', '추천이 없습니다.');
  a.proposals.forEach((p, index) => {
    const routine = b.reachable && p.routineRef ? b.routines.find((r) => r.id === p.routineRef) : undefined;
    const executions = b.reachable && p.routineRef ? b.executions.filter((e) => e.routineId === p.routineRef) : [];
    const reactions = a.reactions.filter((r) => r.routineRef === p.routineRef);
    lines.push(
      '',
      `### 2.${index + 1} ${label(KIND, p.routineKind)} · ${p.placeName ?? '장소 이름 없음'} (${label(MODE, p.mode)})`,
      '',
      '| 단계 | 내용 |',
      '|---|---|',
      `| A 추천 | ${label(STATUS, p.status)}, 버전 ${p.version}, 확신 ${label(CONFIDENCE, p.confidenceLevel)}${p.includesSynthetic ? ', 합성 자료 포함' : ''} |`,
      `| A 근거 | 주 근거 ${p.evidence.primary}건, 보조 근거 ${p.evidence.supporting}건 |`,
      `| A 설명 | ${cell(p.explanation ?? '-')} |`,
      `| 사용자 응답 | ${p.responses.length ? p.responses.map((r) => `${label(RESPONSE, r.response)}(v${r.version}${r.approvalState ? `, B 등록 ${r.approvalState}` : ''})`).join(' → ') : '아직 없음'} |`,
      `| B 루틴 | ${routine ? `${cell(routine.name)}, ${routine.status === 'active' ? '켜짐' : '꺼짐'}, 버전 ${routine.version}, ${schedule(routine.schedule)}, 다음 ${routine.nextRunAt ?? '없음'}` : p.routineRef ? (b.reachable ? 'B 목록에 없음' : 'B를 읽지 못함') : '없음'} |`,
      `| B 실행 | ${executions.length ? [...countBy(executions, (e) => label(EXECUTION, e.status))].map(([k, n]) => `${k} ${n}`).join(', ') : '없음'} |`,
      `| A가 받은 반응 | ${reactions.length ? [...countBy(reactions, (r) => reactionLabel(r.kind))].map(([k, n]) => `${k} ${n}`).join(', ') : '없음'} |`,
      `| A 조정 | ${p.tuning ? tuningText(p.tuning) : '없음'} |`,
    );
    const own = findings.filter((f) => f.proposalId === p.proposalId);
    if (own.length) lines.push('', ...own.map((f) => `- ${mark(f.level)} ${f.text}`));
  });
  const general = findings.filter((f) => f.proposalId === null);
  lines.push('', '## 3. 추천과 묶이지 않는 점검', '');
  lines.push(...(general.length ? general.map((f) => `- ${mark(f.level)} ${f.text}`) : ['- 없습니다.']));
  lines.push('', '## 읽는 법', '',
    '- 어긋남은 한쪽에만 있는 기록입니다. 진행 중은 전달을 기다리는 기록이라 잠시 뒤 다시 만들면 바뀔 수 있습니다.',
    '- B 실행 결과와 A 반응은 루틴별 건수로 맞춥니다. B가 보내는 반응에는 실행 번호가 없기 때문입니다.',
    '- 루틴 변경·삭제로 취소된 실행은 B가 반응을 보내지 않으므로 대조에서 뺍니다.',
    '- 트랙 B는 B 서버의 개발 사용자로 읽습니다. B의 `DEV_USER_ID`가 이 사용자와 같아야 합니다.');
  return `${lines.join('\n')}\n`;
}

const mark = (level: Finding['level']) => ({ mismatch: '❌ 어긋남:', waiting: '⏳ 진행 중:', ok: '✅' })[level];

function tuningText(t: NonNullable<ProposalTrace['tuning']>): string {
  const parts: string[] = [];
  if (t.blocked) parts.push('다시 추천 안 함');
  if (t.suppressedUntil) parts.push(`${t.suppressedUntil}까지 쉼`);
  if (t.adjustment) parts.push(`조정: ${t.adjustment}`);
  if (t.skipStreak) parts.push(`연속 건너뜀 ${t.skipStreak}`);
  if (t.snoozeCount) parts.push(`미룸 ${t.snoozeCount}`);
  if (t.reason) parts.push(`이유: ${t.reason}`);
  return parts.length ? parts.join(', ') : '변화 없음';
}
