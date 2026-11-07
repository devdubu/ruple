// 서비스 계층의 업무 오류. HTTP 계층이 상태 코드로 바꿉니다(not_found 404, invalid 400, 그 밖은 409).

export type RoutineErrorCode = 'not_found' | 'version_conflict' | 'state_conflict' | 'command_mismatch' | 'invalid';

export class RoutineError extends Error {
  constructor(public readonly code: RoutineErrorCode, message?: string) { super(message ?? code); }
}
