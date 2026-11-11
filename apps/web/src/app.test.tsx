import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppShell, createHomeFeature, defineAppFeatures } from '@ruple/presentation';
import { contextFeature } from '@ruple/context-ui';
import { automationFeature } from '@ruple/automation-ui';
import { interactionFeature } from '@ruple/interaction-ui';
import type { ReactNode } from 'react';
import { createConfiguredClients } from './lib/api';
import { AppProviders } from './providers';

// Feature cards read through the injected clients; static rendering sends no request.
const markup = (ui: ReactNode) => renderToStaticMarkup(
  <AppProviders device="phone" cacheScope="test" clients={createConfiguredClients()}>{ui}</AppProviders>,
);

describe('standalone track shells', () => {
  it('renders track A without track B features or a server connection', () => {
    const html = markup(<AppShell features={[contextFeature]} />);
    expect(html).toContain('근거와 제안');
    expect(html).toContain('>제안<');
    expect(html).not.toContain('>루틴<');
  });
  it('renders track B without track A features or a server connection', () => {
    const html = markup(<AppShell features={[automationFeature, interactionFeature]} />);
    expect(html).toContain('루틴 관리');
    expect(html).toContain('>실행<');
    expect(html).not.toContain('>제안<');
  });
  it('shows only the home cards of the features in each track', () => {
    const { Component: TrackA } = createHomeFeature([contextFeature]);
    const trackA = markup(<TrackA />);
    expect(trackA).toContain('근거와 제안 열기');
    expect(trackA).not.toContain('루틴 관리 열기');
    const { Component: TrackB } = createHomeFeature([automationFeature, interactionFeature]);
    const trackB = markup(<TrackB />);
    expect(trackB).toContain('루틴 관리 열기');
    expect(trackB).toContain('실행과 알림 열기');
    expect(trackB).not.toContain('근거와 제안 열기');
  });
  it('registers the home first and links every card to a registered feature', () => {
    const features = [contextFeature, automationFeature, interactionFeature];
    const app = defineAppFeatures(features);
    expect(app.map((feature) => feature.id)).toEqual(['home', 'context', 'automation', 'interaction', 'settings']);
    const [{ Component: Home }] = app;
    const links = [...markup(<Home />).matchAll(/href="#([^"]+)"/g)].map((match) => match[1]);
    expect(links.sort()).toEqual(features.map((feature) => feature.path).sort());
  });
});
