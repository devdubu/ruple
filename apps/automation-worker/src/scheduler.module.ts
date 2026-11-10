import { Inject, Injectable, Module, type OnApplicationBootstrap, type OnApplicationShutdown, type Type } from '@nestjs/common';
import { publishOutbox, runEvaluationCycle, type Clock, type CycleSummary, type PeerClients, type PublishSummary, type RoutineStore } from '@ruple/automation-server';

// M4 판정 루프를 주기적으로 돌립니다. 🚧 1차는 프로세스 안 타이머입니다. pg-boss 작업 큐로 옮기는 것은 후속.
// 한 번에 한 사이클만 돕니다. 앞 사이클이 끝나지 않았으면 다음 틱은 건너뜁니다.

export interface SchedulerOptions {
  store: RoutineStore;
  clock: Clock;
  /** outbox를 받는 서비스별 클라이언트(interaction-api·context-api). 하나도 없으면 사건이 outbox에 남고 발행하지 않습니다(로그로 알림). */
  peers?: PeerClients;
  onPublish?: (summary: PublishSummary) => void;
  /** 밀리초. 0이면 자동 실행하지 않습니다(시험·수동 실행용). */
  intervalMs: number;
  onCycle?: (summary: CycleSummary) => void;
  onError?: (error: unknown) => void;
}

export const SCHEDULER_OPTIONS = Symbol('scheduler-options');

@Injectable()
export class SchedulerRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running: Promise<CycleSummary> | undefined;

  constructor(@Inject(SCHEDULER_OPTIONS) private readonly options: SchedulerOptions) {}

  onApplicationBootstrap() {
    if (this.options.intervalMs <= 0) return;
    this.timer = setInterval(() => { void this.tick(); }, this.options.intervalMs);
    void this.tick();
  }

  async onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.running?.catch(() => undefined);
  }

  /** 지금 한 사이클을 돌립니다(판정 뒤 outbox 발행). 이미 도는 중이면 그 결과를 기다립니다. */
  tick(): Promise<CycleSummary> {
    if (!this.running) {
      this.running = runEvaluationCycle(this.options.store, this.options.clock)
        .then(async (summary) => {
          this.options.onCycle?.(summary);
          const peers = this.options.peers ?? {};
          if (Object.values(peers).some(Boolean)) this.options.onPublish?.(await publishOutbox(this.options.store, peers, this.options.clock));
          return summary;
        })
        .catch((error: unknown) => { this.options.onError?.(error); throw error; })
        .finally(() => { this.running = undefined; });
    }
    return this.running;
  }
}

export function createSchedulerModule(options: SchedulerOptions): Type {
  @Module({ providers: [{ provide: SCHEDULER_OPTIONS, useValue: options }, SchedulerRunner], exports: [SchedulerRunner] })
  class SchedulerModule {}
  return SchedulerModule;
}
