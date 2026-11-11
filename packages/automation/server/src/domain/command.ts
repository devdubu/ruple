import { createHash } from 'node:crypto';

// 명령 중복 처리. 모든 사용자 명령은 command_ref를 갖고, 같은 키에 같은 내용이 다시 오면 처음 결과를 돌려줍니다.
// 같은 키에 다른 내용이 오면 거부합니다. 네트워크가 끊겨 같은 요청이 두 번 오거나 폰과 차에서 연달아 누르는 일을 막습니다.

export interface CommandReceipt<TResult = unknown> {
  commandRef: string;
  requestDigest: string;
  result: TResult;
}

export type CommandDecision<TResult = unknown> =
  | { kind: 'process' }
  | { kind: 'replay'; result: TResult }
  | { kind: 'reject'; reason: 'digest_mismatch' };

/** 요청 내용의 요약값. 키 순서와 공백에 영향받지 않습니다. */
export function requestDigest(payload: unknown): string {
  return createHash('sha256').update(canonical(payload)).digest('hex');
}

export function decideCommand<TResult>(existing: CommandReceipt<TResult> | null | undefined, digest: string): CommandDecision<TResult> {
  if (!existing) return { kind: 'process' };
  if (existing.requestDigest === digest) return { kind: 'replay', result: existing.result };
  return { kind: 'reject', reason: 'digest_mismatch' };
}

export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`);
  return `{${entries.join(',')}}`;
}
