import { Module } from '@nestjs/common';
import { createServiceApp, type ServiceOptions } from '@ruple/platform-server';
import { MemoryRoutineStore, type Clock, type RoutineStore } from '@ruple/automation-server';
import { createExecutionsModule } from './executions/executions.module';
import { createRoutinesModule } from './routines/routines.module';

export const service: ServiceOptions = { service: 'automation-api', defaultPort: 3002 };

export interface AppOptions extends Omit<ServiceOptions, 'service' | 'defaultPort' | 'module'> {
  /** 루틴 저장소. 비우면 메모리 저장소(시험·DB 없는 로컬 부팅용). */
  store?: RoutineStore;
  clock?: Clock;
}

// 서비스 정의. main과 테스트가 같은 정의를 씁니다. 도메인 모듈은 여기에 붙이고 공통 런타임은 건드리지 않습니다.
export function serviceOptions(options: AppOptions = {}): ServiceOptions {
  const { store = new MemoryRoutineStore(), clock = { now: () => new Date() }, readinessChecks = [], ...rest } = options;
  return {
    ...rest, ...service,
    module: createDomainModule(store, clock),
    readinessChecks: [...readinessChecks, () => store.ready()],
  };
}

function createDomainModule(store: RoutineStore, clock: Clock) {
  @Module({ imports: [createRoutinesModule(store, clock), createExecutionsModule(store, clock)] })
  class AutomationModule {}
  return AutomationModule;
}

export function createApp(options: AppOptions = {}) {
  return createServiceApp(serviceOptions(options));
}
