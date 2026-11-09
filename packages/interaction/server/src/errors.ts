// 서비스 계층의 업무 오류. HTTP 계층이 상태 코드로 바꿉니다(not_found 404, invalid 400, 그 밖은 409). automation-server와 같은 모양입니다.

export type InteractionErrorCode = 'not_found' | 'state_conflict' | 'invalid';

export class InteractionError extends Error {
  constructor(public readonly code: InteractionErrorCode, message?: string) { super(message ?? code); }
}
