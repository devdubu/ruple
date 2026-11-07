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
  const device = useDeviceProfile();
  const value = useMemo<ExecutionSource>(() => (mode === 'api' ? createApiExecutionSource(automation, device) : mockExecutions), [mode, automation, device]);
  return <SourceContext value={value}>{children}</SourceContext>;
}

export const useExecutionSource = (): ExecutionSource => useContext(SourceContext) ?? mockExecutions;

export const todayKey = serviceQueryKey('automation', 'executions', 'today');

export function useTodayExecutions() {
  const source = useExecutionSource();
  return useQuery({ queryKey: todayKey, queryFn: () => source.listToday() });
}

/** 명령 하나를 보내고 결과 문구를 토스트로 띄운다. 성공이든 실패든 오늘 목록을 다시 읽어 최신 상태를 보여준다. */
export function useCommandRunner() {
  const queryClient = useQueryClient();
  return async <T,>(work: () => Promise<T>, done: (result: T) => string): Promise<T | undefined> => {
    try {
      const result = await work();
      notify(done(result));
      return result;
    } catch (error) {
      notify(apiErrorDetails(error).message);
      return undefined;
    } finally {
      await queryClient.invalidateQueries({ queryKey: todayKey });
    }
  };
}
