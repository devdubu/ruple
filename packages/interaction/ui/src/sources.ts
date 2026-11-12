// 화면이 쓰는 실행 건 저장소 경계. 실행 건은 자동화 API(/api/v1/executions), 알림과 차량 작업은 interaction API를 부른다. 목업 구현은 mock.ts에 있다.
import { ApiError, type ApiClients } from '@ruple/platform-client';
import type { DeviceProfile } from '@ruple/presentation';
import { decodeExecution, decodePastPage, decodePresentationList, decodeTodayList, decodeVehicleAction, decodeVehicleActionList } from './decode';
import {
  isOpenAlert, newCommandRef, randomId, screenTimeZone, type Execution, type ExecutionCommand, type ExecutionPage, type VehicleAction,
} from './model';

export interface ExecutionSource {
  mode: 'mock' | 'api';
  /** 화면 시간대의 오늘에 예정된 건과, 날짜와 상관없이 차량에 요청한 뒤 진행 중인 건. 예정 시각 오름차순 */
  listToday(): Promise<Execution[]>;
  /** 오늘보다 앞선 날의 끝난 건을 최근 순으로. nextCursor로 이어 읽는다 */
  listPast(cursor?: string): Promise<ExecutionPage>;
  /** 응답은 명령 뒤의 실행 건. 차량에 요청한 건의 취소는 요청만 접수되므로(202) 상태가 그대로일 수 있다 */
  command(id: string, command: ExecutionCommand): Promise<Execution>;
  /**
   * 이 기기에 온 알림형 실행 건. API 모드는 interaction의 표시 요청을 가져간다. 처음 가져가는 순간 서버가 "전달됨"으로 기록하고
   * M4에 전달 결과를 보내므로, 읽는 것 자체가 전달이다. 목업은 오늘 목록에서 때가 된 알림형 건을 돌려준다.
   */
  listAlerts(): Promise<Execution[]>;
  /**
   * 차량 앱 대역. 🚧 실제 차량 앱(Pleos SDK)이 생기기 전까지 웹 차량 화면이 interaction의 작업을 가져가 길안내 시작·종료를 보고한다.
   * 응답은 보고 직후의 실행 건이다. API 모드에서는 보고가 interaction outbox를 거쳐 M4에 닿기 전이라 상태가 아직 그대로일 수 있다.
   */
  vehicle?: {
    start(id: string): Promise<Execution>;
    finish(id: string): Promise<Execution>;
    /**
     * 차량이 가져간 뒤 들어온 취소 요청을 확정한다. 취소 요청이 적힌 열린 작업마다 cancelled를 보고하고, 보고한 건을 돌려준다.
     * 실행 건은 그 보고가 M4에 닿은 뒤 취소되므로, 화면은 돌려받은 건을 먼저 치운다. 목업은 취소가 바로 확정돼 빈 목록이다.
     */
    confirmCancels(): Promise<CancelledAction[]>;
  };
  /** 목업 전용: 알림형 건의 "다녀왔어요". 🚧 해소 계약은 트랙 A 방문 판정과 맞춘 뒤 */
  resolve?(id: string): Promise<Execution>;
}

export interface CancelledAction { executionRef: string; routineName: string }

const CANCELLABLE: readonly VehicleAction['status'][] = ['sent', 'accepted', 'in_progress'];

export interface SourceClients { automation: ApiClients['automation']; interaction: ApiClients['interaction'] }

export function createApiExecutionSource({ automation, interaction }: SourceClients, device: DeviceProfile): ExecutionSource {
  const tz = screenTimeZone();
  const execution = (id: string) => automation.get(`/api/v1/executions/${encodeURIComponent(id)}`, decodeExecution);
  // 차량이 가져가는 순간 받음(received)은 전달됨(sent)이 된다. 보고는 그 작업 ID로 올린다.
  const openAction = async (executionId: string): Promise<VehicleAction> => {
    const actions = await interaction.get('/api/v1/vehicle-actions', decodeVehicleActionList);
    const action = actions.find((item) => item.executionRef === executionId);
    if (!action) throw new ApiError('http', { status: 404, code: 'NOT_FOUND' });
    return action;
  };
  const report = (action: VehicleAction, status: 'accepted' | 'in_progress' | 'succeeded' | 'cancelled', sdkEvent?: 'route_started' | 'route_cancelled') =>
    interaction.request(`/api/v1/vehicle-actions/${encodeURIComponent(action.id)}/reports`, decodeVehicleAction, {
      method: 'POST', body: { reportRef: randomId(), status, ...(sdkEvent ? { sdkEvent } : {}), reportedAt: new Date().toISOString() },
    });
  return {
    mode: 'api',
    listToday: () => automation.get(`/api/v1/executions?view=today&tz=${encodeURIComponent(tz)}`, decodeTodayList),
    listPast: (cursor) => automation.get(`/api/v1/executions?view=past${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, decodePastPage),
    command: (id, command) => automation.request(`/api/v1/executions/${encodeURIComponent(id)}/${command}`, decodeExecution, {
      method: 'POST', body: { commandRef: newCommandRef(device) },
    }),
    // 전달 목록은 만료 전까지 남으므로, 실행 건 쪽에서 연기·종료된 알림은 카드에서 뺀다.
    async listAlerts() {
      const presentations = await interaction.get(`/api/v1/presentations?device=${device}`, decodePresentationList);
      const refs = [...new Set(presentations.map((item) => item.executionRef))];
      return (await Promise.all(refs.map(execution))).filter(isOpenAlert);
    },
    vehicle: {
      // 접수 뒤 시작. 차량 앱이 요청을 받고(accepted) 내비가 안내를 시작한(in_progress) 두 보고를 그대로 흉내 낸다.
      async start(id) {
        let action = await openAction(id);
        if (action.status === 'sent') action = await report(action, 'accepted');
        if (action.status === 'accepted') await report(action, 'in_progress', 'route_started');
        return execution(id);
      },
      // 길안내 종료. 도착이 아니다. 방문 판정은 트랙 A가 한다.
      async finish(id) {
        const action = await openAction(id);
        await report(action, 'succeeded');
        return execution(id);
      },
      // 폰에서 취소한 건. 실제 차량 앱이라면 여기서 내비 안내를 멈춘다. 보고가 실패한 건은 다음 주기에 다시 시도한다.
      async confirmCancels() {
        const actions = await interaction.get('/api/v1/vehicle-actions', decodeVehicleActionList);
        const pending = actions.filter((action) => action.cancelRequestedAt && CANCELLABLE.includes(action.status));
        const confirmed: CancelledAction[] = [];
        for (const action of pending) {
          await report(action, 'cancelled', 'route_cancelled');
          confirmed.push({ executionRef: action.executionRef, routineName: action.routineName });
        }
        return confirmed;
      },
    },
  };
}
