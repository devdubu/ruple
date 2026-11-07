// 화면이 쓰는 실행 건 저장소 경계. 자동화 API(/api/v1/executions)를 부른다. 목업 구현은 mock.ts에 있다.
import type { ApiClients } from '@ruple/platform-client';
import type { DeviceProfile } from '@ruple/presentation';
import { decodeExecution, decodePastPage, decodeTodayList } from './decode';
import { newCommandRef, screenTimeZone, type Execution, type ExecutionCommand, type ExecutionPage } from './model';

export interface ExecutionSource {
  mode: 'mock' | 'api';
  /** 화면 시간대의 오늘에 예정된 건과, 날짜와 상관없이 차량에 요청한 뒤 진행 중인 건. 예정 시각 오름차순 */
  listToday(): Promise<Execution[]>;
  /** 오늘보다 앞선 날의 끝난 건을 최근 순으로. nextCursor로 이어 읽는다 */
  listPast(cursor?: string): Promise<ExecutionPage>;
  /** 응답은 명령 뒤의 실행 건. 차량에 요청한 건의 취소는 요청만 접수되므로(202) 상태가 그대로일 수 있다 */
  command(id: string, command: ExecutionCommand): Promise<Execution>;
  /** 목업 전용: 차량 앱이 할 보고를 대신한다. API 모드에는 없다(차량 보고는 M5가 interaction-api로 보낸다). */
  vehicle?: { start(id: string): Promise<Execution> };
  /** 목업 전용: 알림형 건의 "다녀왔어요". 🚧 해소 계약은 트랙 A 방문 판정과 맞춘 뒤 */
  resolve?(id: string): Promise<Execution>;
}

export function createApiExecutionSource(client: ApiClients['automation'], device: DeviceProfile): ExecutionSource {
  const tz = screenTimeZone();
  return {
    mode: 'api',
    listToday: () => client.get(`/api/v1/executions?view=today&tz=${encodeURIComponent(tz)}`, decodeTodayList),
    listPast: (cursor) => client.get(`/api/v1/executions?view=past${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, decodePastPage),
    command: (id, command) => client.request(`/api/v1/executions/${encodeURIComponent(id)}/${command}`, decodeExecution, {
      method: 'POST', body: { commandRef: newCommandRef(device) },
    }),
  };
}
