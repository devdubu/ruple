import { nextFreeDueAt, occurrenceKey, type Schedule } from '../domain/schedule';
import { DAY_MS } from '../domain/time';
import type { RoutineRecord, RoutineUnitOfWork, StoredExecution } from './types';

// 다음 회차를 잡는 규칙. 서비스(등록·켜기·수정·건너뛰기)와 판정 루프가 같이 씁니다.
// 한 루틴은 일정 시간대의 하루에 회차 하나만 가집니다. 그 날짜에 실행 건이 이미 있으면 끝났든(종료·실패·만료)
// 사용자가 닫았든(취소·건너뛰기) 그 회차는 쓴 것으로 보고 다음 회차로 넘어갑니다.
// 예정 시각보다 일찍 끝난 길안내나 "오늘 실행 취소"를 한 회차가 같은 날 다시 잡히지 않게 하려는 것입니다.

/** 루틴이 바뀌거나 꺼지거나 지워져 시스템이 닫은 건. 사용자가 그 회차를 버린 것이 아니므로 새 정의나 다시 켠 루틴이 같은 회차를 다시 잡을 수 있습니다. */
function releasesOccurrence(execution: StoredExecution): boolean {
  return execution.status === 'cancelled' && (execution.cancelReason === 'routine_changed' || execution.cancelReason === 'routine_deleted');
}

/** after 이후 첫 예정 시각 가운데 이 루틴이 아직 쓰지 않은 회차. 남은 회차가 없으면 null입니다. */
export async function nextPlannableDueAt(uow: RoutineUnitOfWork, routine: RoutineRecord, schedule: Schedule, after: Date): Promise<Date | null> {
  // 후보는 after보다 뒤이므로 after가 속한 날짜부터 보면 됩니다. 시간대 차이를 넉넉히 덮도록 이틀 앞부터 읽습니다.
  const rows = await uow.listExecutionsForSubject(routine.subjectRef, { dueFrom: new Date(after.getTime() - 2 * DAY_MS), order: 'asc' });
  const taken = new Set(rows.filter((e) => e.routineId === routine.id && !releasesOccurrence(e)).map((e) => occurrenceKey(schedule, e.dueAt)));
  return nextFreeDueAt(schedule, after, taken);
}
