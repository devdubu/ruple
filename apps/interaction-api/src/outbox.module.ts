import { Inject, Injectable, Module, type OnApplicationBootstrap, type OnApplicationShutdown, type Type } from '@nestjs/common';
import { publishOutbox, type Clock, type InteractionStore, type PeerClient, type PublishSummary } from '@ruple/interaction-server';

// interaction outbox를 automation-api로 보내는 타이머. 🚧 1차는 API 프로세스 안 타이머. 워커 분리·pg-boss는 후속.
// 한 번에 한 발행만 돕니다. 앞 발행이 끝나지 않았으면 다음 틱은 건너뜁니다.

export interface OutboxOptions {
  store: InteractionStore;
  clock: Clock;
  automation?: PeerClient;
  /** 밀리초. 0이면 자동 실행하지 않습니다(시험·수동용). */
  intervalMs: number;
  onPublish?: (summary: PublishSummary) => void;
  onError?: (error: unknown) => void;
}

export const OUTBOX_OPTIONS = Symbol('outbox-options');

@Injectable()
export class OutboxRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running: Promise<PublishSummary | null> | undefined;

  constructor(@Inject(OUTBOX_OPTIONS) private readonly options: OutboxOptions) {}

  onApplicationBootstrap() {
    if (this.options.intervalMs <= 0 || !this.options.automation) return;
    this.timer = setInterval(() => { void this.tick(); }, this.options.intervalMs);
  }

  async onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.running?.catch(() => undefined);
  }

  /** 지금 한 번 발행합니다. 보낼 곳이 없으면 null. */
  tick(): Promise<PublishSummary | null> {
    if (!this.options.automation) return Promise.resolve(null);
    if (!this.running) {
      this.running = publishOutbox(this.options.store, this.options.automation, this.options.clock)
        .then((summary) => { this.options.onPublish?.(summary); return summary; })
        .catch((error: unknown) => { this.options.onError?.(error); throw error; })
        .finally(() => { this.running = undefined; });
    }
    return this.running;
  }
}

export function createOutboxModule(options: OutboxOptions): Type {
  @Module({ providers: [{ provide: OUTBOX_OPTIONS, useValue: options }, OutboxRunner], exports: [OutboxRunner] })
  class OutboxModule {}
  return OutboxModule;
}
