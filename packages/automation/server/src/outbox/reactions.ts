import type { ExecutionEvent, ExecutionState } from '../domain/execution';
import type { OutboxRecord, RoutineRecord, RoutineStatus, RoutineUnitOfWork } from '../routines/types';

// 트랙 A로 보내는 반응(context-routine-reaction 0.1 초안, 트랙 A 요청 B4 2026-11-10). 제안에서 나온 루틴에 일어난 일을 알리고,
// 트랙 A는 그것으로 다음 제안을 조정합니다. 루틴·실행 건의 정본은 여기이고 트랙 A는 학습 근거로만 씁니다.
// 직접 등록한 루틴(source: manual)은 트랙 A가 모르는 루틴이라 보내지 않습니다. 같은 트랜잭션에서 outbox에 넣고 워커가 발행합니다.

export const REACTION_KINDS = [
  'routine_deleted', 'routine_disabled', 'routine_enabled',
  'execution_skipped', 'alert_snoozed', 'execution_succeeded', 'execution_failed', 'execution_unconfirmed', 'execution_expired',
] as const;
export type ReactionKind = (typeof REACTION_KINDS)[number];

export const ROUTINE_REACTION_EVENT = 'RoutineReaction';

/** 실행 건 전이가 트랙 A에 알릴 반응이면 그 종류. 사용자가 건너뛰거나 취소한 것은 "건너뜀", 루틴 변경·삭제로 취소된 것은 보내지 않습니다. */
export function reactionOf(event: ExecutionEvent, execution: ExecutionState): ReactionKind | null {
  switch (event.toStatus) {
    case 'snoozed': return 'alert_snoozed';
    case 'cancelled': return execution.cancelReason === 'user_skip' || execution.cancelReason === 'user_cancel' ? 'execution_skipped' : null;
    case 'succeeded': return 'execution_succeeded';
    case 'failed': return 'execution_failed';
    case 'unconfirmed': return 'execution_unconfirmed';
    case 'expired': return 'execution_expired';
    default: return null;
  }
}

/** 루틴 상태 변화가 알릴 반응이면 그 종류. */
export function routineReactionOf(previous: RoutineStatus, next: RoutineStatus): ReactionKind | null {
  if (previous === next) return null;
  if (next === 'deleted') return 'routine_deleted';
  if (next === 'inactive') return 'routine_disabled';
  if (next === 'active' && previous === 'inactive') return 'routine_enabled';
  return null;
}

export interface ReactionPayload extends Record<string, unknown> {
  routineId: string;
  routineVersion: number;
  subjectRef: string;
  reaction: ReactionKind;
  occurredAt: string;
}

/** 제안에서 나온 루틴이면 반응을 outbox에 넣습니다. 그 밖의 루틴은 조용히 넘어갑니다. */
export async function appendReaction(
  uow: Pick<RoutineUnitOfWork, 'appendOutbox'>, routine: Pick<RoutineRecord, 'id' | 'subjectRef' | 'source' | 'currentVersion'>,
  reaction: ReactionKind | null, at: Date,
): Promise<void> {
  if (!reaction || routine.source !== 'proposal') return;
  const payload: ReactionPayload = { routineId: routine.id, routineVersion: routine.currentVersion, subjectRef: routine.subjectRef, reaction, occurredAt: at.toISOString() };
  const record: OutboxRecord = { aggregateKind: 'routine', aggregateId: routine.id, eventType: ROUTINE_REACTION_EVENT, payload, createdAt: at };
  await uow.appendOutbox(record);
}
