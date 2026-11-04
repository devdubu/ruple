import { StrictMode } from 'react';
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
  const features: FeatureEntry[] = [];
  if (track !== 'b') features.push((await import('@ruple/context-ui')).contextFeature);
  if (track !== 'a') {
    const automation = await import('@ruple/automation-ui');
    // 🚧 제안 카드가 들어갈 "근거와 제안" 자리는 트랙 A 패키지에 있다. 트랙 B 단독 실행에서만 임시 페이지로 대신 보여준다.
    if (track === 'b') features.push(automation.proposalFeature);
    features.push(automation.automationFeature);
    features.push((await import('@ruple/interaction-ui')).interactionFeature);
  }
  if (import.meta.env.DEV && import.meta.env.VITE_UI_PREVIEW === 'true') {
    features.push((await import('./dev/ui-preview')).uiPreviewFeature);
  }
  const appFeatures = defineAppFeatures(features);
  const root = document.getElementById('root');
  if (!root) throw new Error('Root element is missing');
  const clients = createConfiguredClients();
  createRoot(root).render(<StrictMode><AppProviders clients={clients} device={device as DeviceProfile} cacheScope={`anonymous:${track}`}>
    <AppShell features={appFeatures} brandMark={`${import.meta.env.BASE_URL}ruple-symbol.png`} />
  </AppProviders></StrictMode>);
}

void start().catch(() => {
  const root = document.getElementById('root');
  if (root) createRoot(root).render(<div className="mx-auto max-w-xl p-6"><ErrorState title="화면을 불러오지 못했어요" onRetry={() => window.location.reload()} /></div>);
});
