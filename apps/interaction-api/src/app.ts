import { Module } from '@nestjs/common';
import { createServiceApp, type ServiceOptions } from '@ruple/platform-server';
import { MemoryInteractionStore, type Clock, type InteractionStore, type PeerClient, type PublishSummary } from '@ruple/interaction-server';
import { createDispatchModule } from './dispatch/dispatch.module';
import { createOutboxModule } from './outbox.module';

export const service: ServiceOptions = { service: 'interaction-api', defaultPort: 3003 };

export interface AppOptions extends Omit<ServiceOptions, 'service' | 'defaultPort' | 'module'> {
  /** 저장소. 비우면 메모리 저장소(시험·DB 없는 로컬 부팅용). */
  store?: InteractionStore;
  clock?: Clock;
  /** 보고를 받을 automation-api. 없으면 outbox가 쌓이기만 합니다. */
  automation?: PeerClient;
  /** outbox 발행 주기(밀리초). 기본 15초. 0이면 자동 발행 없음. */
  publishIntervalMs?: number;
  onPublish?: (summary: PublishSummary) => void;
}

// 서비스 정의. main과 테스트가 같은 정의를 씁니다. 도메인 모듈은 여기에 붙이고 공통 런타임은 건드리지 않습니다.
export function serviceOptions(options: AppOptions = {}): ServiceOptions {
  const { store = new MemoryInteractionStore(), clock = { now: () => new Date() }, automation, publishIntervalMs = 15_000, onPublish, readinessChecks = [], ...rest } = options;
  @Module({ imports: [createDispatchModule(store, clock), createOutboxModule({
    store, clock, automation, intervalMs: publishIntervalMs, onPublish,
    onError: () => console.info(JSON.stringify({ event: 'outbox.publish.failed', service: service.service })),
  })] })
  class InteractionModule {}
  return { ...rest, ...service, module: InteractionModule, readinessChecks: [...readinessChecks, () => store.ready()] };
}

export function createApp(options: AppOptions = {}) {
  return createServiceApp(serviceOptions(options));
}
