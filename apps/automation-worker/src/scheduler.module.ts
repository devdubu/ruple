import { Inject, Injectable, Module, type OnApplicationBootstrap, type OnApplicationShutdown, type Type } from '@nestjs/common';
import { runEvaluationCycle, type Clock, type CycleSummary, type RoutineStore } from '@ruple/automation-server';

// M4 판정 루프를 주기적으로 돌립니다. 🚧 1차는 프로세스 안 타이머입니다. pg-boss 작업 큐로 옮기는 것은 후속.
// 한 번에 한 사이클만 돕니다. 앞 사이클이 끝나지 않았으면 다음 틱은 건너뜁니다.

export interface SchedulerOptions {
  store: RoutineStore;
  clock: Clock;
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

  /** 지금 한 사이클을 돌립니다. 이미 도는 중이면 그 결과를 기다립니다. */
  tick(): Promise<CycleSummary> {
    if (!this.running) {
      this.running = runEvaluationCycle(this.options.store, this.options.clock)
        .then((summary) => { this.options.onCycle?.(summary); return summary; })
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
