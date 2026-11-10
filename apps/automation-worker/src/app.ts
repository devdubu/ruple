import { createServiceApp, type ServiceOptions } from '@ruple/platform-server';
import { MemoryRoutineStore, type Clock, type CycleSummary, type PeerClient, type PublishSummary, type RoutineStore } from '@ruple/automation-server';
import { createSchedulerModule } from './scheduler.module';

export const service: ServiceOptions = { service: 'automation-worker', defaultPort: 3004 };

export interface WorkerOptions extends Omit<ServiceOptions, 'service' | 'defaultPort' | 'module'> {
  store?: RoutineStore;
  clock?: Clock;
  /** 판정 주기(밀리초). 기본 1분. 0이면 자동 실행 없음. */
  intervalMs?: number;
  onCycle?: (summary: CycleSummary) => void;
  /** outbox를 받을 interaction-api(차량 작업·표시 요청). */
  interaction?: PeerClient;
  /** outbox를 받을 context-api(트랙 A 반응). 둘 다 없으면 발행하지 않습니다. */
  context?: PeerClient;
  onPublish?: (summary: PublishSummary) => void;
}

// 워커는 HTTP 기술 상태(health·ready)만 노출하고 업무 경로는 두지 않습니다. 판정 루프가 이 프로세스의 본업입니다.
export function serviceOptions(options: WorkerOptions = {}): ServiceOptions {
  const { store = new MemoryRoutineStore(), clock = { now: () => new Date() }, intervalMs = 60_000, onCycle, interaction, context, onPublish, readinessChecks = [], ...rest } = options;
  return {
    ...rest, ...service,
    module: createSchedulerModule({
      store, clock, intervalMs, onCycle, peers: { interaction, context }, onPublish,
      onError: () => console.info(JSON.stringify({ event: 'scheduler.cycle.failed', service: service.service })),
    }),
    readinessChecks: [...readinessChecks, () => store.ready()],
  };
}

export function createApp(options: WorkerOptions = {}) {
  return createServiceApp(serviceOptions(options));
}
