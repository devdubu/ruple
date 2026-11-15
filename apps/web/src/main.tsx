import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppShell, ErrorState, defineAppFeatures, type DeviceProfile, type FeatureEntry } from '@ruple/presentation';
import { AppProviders } from './providers';
import { createConfiguredClients } from './lib/api';
import './style.css';

async function start() {
  const track = import.meta.env.VITE_DEV_TRACK ?? 'all';
  if (!['a', 'b', 'all'].includes(track)) throw new Error('VITE_DEV_TRACK must be a, b, or all');
  const device = import.meta.env.VITE_DEVICE_PROFILE ?? 'phone';
  if (!['phone', 'car'].includes(device)) throw new Error('VITE_DEVICE_PROFILE must be phone or car');
  // 트랙 B 화면의 저장소. mock은 서버 없이 샘플로 돌고, api는 자동화·컨텍스트 API를 부른다. 트랙 A 화면은 아직 저장소 선택이 없다.
  const dataSource = import.meta.env.VITE_DATA_SOURCE ?? 'mock';
  if (!['mock', 'api'].includes(dataSource)) throw new Error('VITE_DATA_SOURCE must be mock or api');
  const features: FeatureEntry[] = [];
  const wrappers: ((children: ReactNode) => ReactNode)[] = [];
  if (track !== 'b') features.push((await import('@ruple/context-ui')).contextFeature);
  if (track !== 'a') {
    const automation = await import('@ruple/automation-ui');
    const interaction = await import('@ruple/interaction-ui');
    // 🚧 제안 카드가 들어갈 "근거와 제안" 자리는 트랙 A 패키지에 있다. 트랙 B 단독 실행에서만 임시 페이지로 대신 보여준다.
    if (track === 'b') features.push(automation.proposalFeature);
    features.push(automation.automationFeature);
    features.push(interaction.interactionFeature);
    wrappers.push((children) => <automation.AutomationSourcesProvider mode={dataSource as 'mock' | 'api'}>{children}</automation.AutomationSourcesProvider>);
    wrappers.push((children) => <interaction.ExecutionSourceProvider mode={dataSource as 'mock' | 'api'}>{children}</interaction.ExecutionSourceProvider>);
  }
  if (import.meta.env.DEV && import.meta.env.VITE_UI_PREVIEW === 'true') {
    features.push((await import('./dev/ui-preview')).uiPreviewFeature);
  }
  const appFeatures = defineAppFeatures(features);
  const root = document.getElementById('root');
  if (!root) throw new Error('Root element is missing');
  const clients = createConfiguredClients();
  const shell = wrappers.reduceRight<ReactNode>((children, wrap) => wrap(children),
    <AppShell features={appFeatures} brandMark={`${import.meta.env.BASE_URL}ruple-symbol.png`} />);
  createRoot(root).render(<StrictMode><AppProviders clients={clients} device={device as DeviceProfile} cacheScope={`anonymous:${track}`}>
    {shell}
  </AppProviders></StrictMode>);
}

void start().catch(() => {
  const root = document.getElementById('root');
  if (root) createRoot(root).render(<div className="mx-auto max-w-xl p-6"><ErrorState title="화면을 불러오지 못했어요" onRetry={() => window.location.reload()} /></div>);
});
