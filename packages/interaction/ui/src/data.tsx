// 화면과 저장소를 잇는다. 공급자가 없으면(시험·독립 실행) 목업 저장소를 쓰고, apps/web이 mode를 api로 주면 서버를 부른다.
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { apiErrorDetails, serviceQueryKey, useApiClient, useQuery, useQueryClient } from '@ruple/platform-client';
import { useDeviceProfile } from '@ruple/presentation';
import { createMockExecutionSource } from './mock';
import { notify } from './notice';
import { createApiExecutionSource, type ExecutionSource } from './sources';

export type DataSourceMode = 'mock' | 'api';

/** 기본 저장소. 시험에서는 reset()으로 샘플로 되돌린다. */
export const mockExecutions = createMockExecutionSource();
const SourceContext = createContext<ExecutionSource | null>(null);

export function ExecutionSourceProvider({ mode, children }: { mode: DataSourceMode; children: ReactNode }) {
  const automation = useApiClient('automation');
  const interaction = useApiClient('interaction');
  const device = useDeviceProfile();
  const value = useMemo<ExecutionSource>(
    () => (mode === 'api' ? createApiExecutionSource({ automation, interaction }, device) : mockExecutions),
    [mode, automation, interaction, device],
  );
  return <SourceContext value={value}>{children}</SourceContext>;
}

export const useExecutionSource = (): ExecutionSource => useContext(SourceContext) ?? mockExecutions;

export const todayKey = serviceQueryKey('automation', 'executions', 'today');
export const alertsKey = (device: 'phone' | 'car') => serviceQueryKey('interaction', 'presentations', device);

// 실행 건 상태는 판정 루프와 interaction outbox를 거쳐 바뀌므로 화면이 명령을 보내도 바로 반영되지 않는다. API 모드에서는 주기적으로 다시 읽는다.
const API_REFRESH_MS = 15_000;
const refreshInterval = (source: ExecutionSource) => (source.mode === 'api' ? API_REFRESH_MS : false);

export function useTodayExecutions() {
  const source = useExecutionSource();
  return useQuery({ queryKey: todayKey, queryFn: () => source.listToday(), refetchInterval: refreshInterval(source) });
}

/** 이 기기에 온 알림. API 모드에서는 읽는 순간 interaction이 전달됨으로 기록한다. */
export function useAlerts() {
  const source = useExecutionSource();
  const device = useDeviceProfile();
  return useQuery({ queryKey: alertsKey(device), queryFn: () => source.listAlerts(), refetchInterval: refreshInterval(source) });
}

const cancelSyncKey = serviceQueryKey('interaction', 'vehicle-actions', 'cancel-sync');

/**
 * 차량 화면 전용. 폰에서 보낸 취소 요청을 주기적으로 확인하고 차량 앱 대역으로서 취소를 확정한다.
 * 확정한 건의 실행 건 ID를 돌려준다. 실행 건 상태는 보고가 M4에 닿은 뒤 바뀌므로 화면은 이 목록으로 먼저 치운다.
 */
export function useVehicleCancelSync(): string[] {
  const source = useExecutionSource();
  const device = useDeviceProfile();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: cancelSyncKey,
    enabled: device === 'car' && source.mode === 'api' && !!source.vehicle,
    refetchInterval: refreshInterval(source),
    queryFn: async () => {
      const confirmed = await source.vehicle!.confirmCancels();
      if (confirmed.length) {
        notify(confirmed.map((item) => `${item.routineName} 요청이 취소됐어요.`).join(' '));
        await queryClient.invalidateQueries({ queryKey: todayKey });
      }
      return confirmed.map((item) => item.executionRef);
    },
  });
  return query.data ?? [];
}

/** 명령 하나를 보내고 결과 문구를 토스트로 띄운다. 성공이든 실패든 오늘 목록과 알림을 다시 읽어 최신 상태를 보여준다. */
export function useCommandRunner() {
  const queryClient = useQueryClient();
  const device = useDeviceProfile();
  return async <T,>(work: () => Promise<T>, done: (result: T) => string): Promise<T | undefined> => {
    try {
      const result = await work();
      notify(done(result));
      return result;
    } catch (error) {
      notify(apiErrorDetails(error).message);
      return undefined;
    } finally {
      await Promise.all([queryClient.invalidateQueries({ queryKey: todayKey }), queryClient.invalidateQueries({ queryKey: alertsKey(device) })]);
    }
  };
}
