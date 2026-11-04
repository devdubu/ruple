import { loadConfig, runService } from '@ruple/platform-server';
import { DrizzleRoutineStore, MemoryRoutineStore, createDatabase, type RoutineStore } from '@ruple/automation-server';
import { service, serviceOptions } from './app';

// 워커는 automation-api와 같은 ruple_automation 계정을 씁니다. 없으면 개발·시험 환경에서만 메모리 저장소로 뜹니다.
function selectStore(): RoutineStore {
  const url = process.env.AUTOMATION_DATABASE_URL;
  if (url) return new DrizzleRoutineStore(createDatabase(url));
  if (loadConfig(service.defaultPort).environment === 'production') throw new Error('AUTOMATION_DATABASE_URL is required in production');
  console.info(JSON.stringify({ event: 'service.store.memory', service: service.service }));
  return new MemoryRoutineStore();
}

void runService(serviceOptions({
  store: selectStore(),
  onCycle: (summary) => console.info(JSON.stringify({ event: 'scheduler.cycle.completed', service: service.service, ...summary })),
}));
