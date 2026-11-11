import { loadConfig, runService } from '@ruple/platform-server';
import { DrizzleRoutineStore, MemoryRoutineStore, createDatabase, createHttpPeerClient, type PeerClient, type RoutineStore } from '@ruple/automation-server';
import { service, serviceOptions } from './app';

// 워커는 automation-api와 같은 ruple_automation 계정을 씁니다. 없으면 개발·시험 환경에서만 메모리 저장소로 뜹니다.
function selectStore(): RoutineStore {
  const url = process.env.AUTOMATION_DATABASE_URL;
  if (url) return new DrizzleRoutineStore(createDatabase(url));
  if (loadConfig(service.defaultPort).environment === 'production') throw new Error('AUTOMATION_DATABASE_URL is required in production');
  console.info(JSON.stringify({ event: 'service.store.memory', service: service.service }));
  return new MemoryRoutineStore();
}

// outbox 발행 대상. 격리 개발에서는 INTERACTION_API_URL=http://127.0.0.1:3003, CONTEXT_API_URL=http://127.0.0.1:3001 처럼 넘깁니다.
// 없는 쪽으로 갈 사건은 보내지 않고 "소비자 없음"으로 기록합니다.
function selectPeer(name: string, variable: string): PeerClient | undefined {
  const url = process.env[variable];
  if (!url) { console.info(JSON.stringify({ event: 'outbox.publisher.disabled', service: service.service, peer: name })); return undefined; }
  return createHttpPeerClient({ baseUrl: url });
}

void runService(serviceOptions({
  store: selectStore(),
  interaction: selectPeer('interaction', 'INTERACTION_API_URL'),
  context: selectPeer('context', 'CONTEXT_API_URL'),
  onCycle: (summary) => console.info(JSON.stringify({ event: 'scheduler.cycle.completed', service: service.service, ...summary })),
  onPublish: (summary) => console.info(JSON.stringify({ event: 'outbox.publish.completed', service: service.service, ...summary })),
}));
