// 화면과 저장소를 잇는다. 공급자가 없으면(시험·독립 실행) 목업 저장소를 쓰고, apps/web이 mode를 api로 주면 서버를 부른다.
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { apiErrorDetails, serviceQueryKey, useApiClient, useQuery, useQueryClient } from '@ruple/platform-client';
import { useDeviceProfile } from '@ruple/presentation';
import { createMockSources } from './mock';
import { notify } from './notice';
import { createApiProposalSource, createApiRoutineSource, type AutomationSources } from './sources';

export type DataSourceMode = 'mock' | 'api';

/** 기본 저장소. 시험에서는 reset()으로 샘플로 되돌린다. */
export const mockSources = createMockSources();
const SourcesContext = createContext<AutomationSources | null>(null);

export function AutomationSourcesProvider({ mode, children }: { mode: DataSourceMode; children: ReactNode }) {
  const automation = useApiClient('automation');
  const context = useApiClient('context');
  const device = useDeviceProfile();
  const value = useMemo<AutomationSources>(() => (mode === 'api'
    ? { mode, routines: createApiRoutineSource(automation, device), proposals: createApiProposalSource(context) }
    : mockSources), [mode, automation, context, device]);
  return <SourcesContext value={value}>{children}</SourcesContext>;
}

export const useAutomationSources = (): AutomationSources => useContext(SourcesContext) ?? mockSources;

export const routinesKey = serviceQueryKey('automation', 'routines');
export const proposalsKey = serviceQueryKey('context', 'proposals');

export function useRoutines() {
  const { routines } = useAutomationSources();
  return useQuery({ queryKey: routinesKey, queryFn: () => routines.list() });
}

export function useProposals() {
  const { proposals } = useAutomationSources();
  return useQuery({ queryKey: proposalsKey, queryFn: () => proposals.list() });
}

/** 명령 하나를 보내고 결과 문구를 토스트로 띄운다. 성공이든 실패든 목록을 다시 읽어 최신 상태(409 뒤 바뀐 내용 포함)를 보여준다. */
export function useCommandRunner(keys: readonly (readonly unknown[])[]) {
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
      await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    }
  };
}
