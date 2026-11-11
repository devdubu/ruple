import { decideCommand, requestDigest } from '../domain/command';
import type { Clock } from '../domain/time';
import type { CommandKind, ReceiptResult, RoutineStore, SchedulerUnitOfWork } from './types';
import { RoutineError } from './errors';

// 사용자 명령 하나를 명령 영수증과 같은 트랜잭션에서 처리합니다. 루틴 명령과 실행 건 명령이 같은 규칙을 씁니다.
// 같은 command_ref에 같은 내용이 다시 오면 처음 결과를 돌려주고, 내용이 다르면 거부합니다.

export const COMMAND_REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export interface CommandEnvelope {
  subjectRef: string;
  deviceRef: string | null;
  commandRef: string;
  kind: CommandKind;
  targetRef: string | null;
  payload: unknown;
}

/** 입력 검사 실패도 거부(rejected promise)로 돌려줍니다. 호출하는 쪽이 try 없이 .catch로 받을 수 있게 합니다. */
export async function runCommand(
  store: RoutineStore, clock: Clock, envelope: CommandEnvelope,
  work: (uow: SchedulerUnitOfWork, now: Date) => Promise<ReceiptResult>,
): Promise<ReceiptResult> {
  const { commandRef, kind, targetRef, payload } = envelope;
  if (typeof commandRef !== 'string' || !COMMAND_REF_PATTERN.test(commandRef)) throw new RoutineError('invalid', 'commandRef');
  const digest = requestDigest({ kind, targetRef, payload });
  return store.schedulerTransaction(async (uow) => {
    const existing = await uow.findReceipt(envelope.subjectRef, commandRef);
    const decision = decideCommand(existing ? { commandRef, requestDigest: existing.requestDigest, result: existing.result } : null, digest);
    if (decision.kind === 'replay') return decision.result;
    if (decision.kind === 'reject') throw new RoutineError('command_mismatch');
    const now = clock.now();
    const result = await work(uow, now);
    const seen = payload && typeof payload === 'object' && 'seenVersion' in payload ? (payload as { seenVersion?: unknown }).seenVersion : null;
    await uow.saveReceipt({
      subjectRef: envelope.subjectRef, deviceRef: envelope.deviceRef, commandRef, requestDigest: digest, kind, targetRef,
      seenVersion: typeof seen === 'number' ? seen : null, result, receivedAt: now,
    });
    return result;
  });
}
