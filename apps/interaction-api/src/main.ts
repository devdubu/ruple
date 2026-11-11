import { loadConfig, runService } from '@ruple/platform-server';
import { DrizzleInteractionStore, MemoryInteractionStore, createDatabase, createHttpPeerClient, type InteractionStore, type PeerClient } from '@ruple/interaction-server';
import { service, serviceOptions } from './app';

// ruple_interaction 계정이 있으면 DB 저장소, 없으면 개발·시험 환경에서만 메모리 저장소로 뜹니다.
function selectStore(): InteractionStore {
  const url = process.env.INTERACTION_DATABASE_URL;
  if (url) return new DrizzleInteractionStore(createDatabase(url));
  if (loadConfig(service.defaultPort).environment === 'production') throw new Error('INTERACTION_DATABASE_URL is required in production');
  console.info(JSON.stringify({ event: 'service.store.memory', service: service.service }));
  return new MemoryInteractionStore();
}

// 보고를 받을 automation-api. 격리 개발에서는 AUTOMATION_API_URL=http://127.0.0.1:3002 처럼 넘깁니다.
function selectAutomation(): PeerClient | undefined {
  const url = process.env.AUTOMATION_API_URL;
  if (!url) { console.info(JSON.stringify({ event: 'outbox.publisher.disabled', service: service.service })); return undefined; }
  return createHttpPeerClient({ baseUrl: url });
}

void runService(serviceOptions({
  store: selectStore(),
  automation: selectAutomation(),
  onPublish: (summary) => console.info(JSON.stringify({ event: 'outbox.publish.completed', service: service.service, ...summary })),
}));
