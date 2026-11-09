import type { EvidenceService, PlaceService, ProposalService } from '@ruple/context-server';
import { createServiceApp, type ServiceOptions } from '@ruple/platform-server';
import { createProposalsModule } from './proposals/proposals.module';

export const service: ServiceOptions = { service: 'context-api', defaultPort: 3001 };

export interface AppOptions extends Omit<ServiceOptions, 'service' | 'defaultPort' | 'module'> {
  /** Business routes are added only when the service has a database behind them. */
  proposals?: ProposalService;
  /** What the car collector uses. */
  evidence?: EvidenceService;
  /** The learned places screen. */
  places?: PlaceService;
  /** Closes what the business routes own when the service stops. */
  shutdown?: () => Promise<void>;
}

// Domain modules are added to this service definition, never to the shared runtime.
export function serviceOptions({ proposals, evidence, places, shutdown, ...rest }: AppOptions = {}): ServiceOptions {
  return { ...rest, ...service, ...(proposals ? { module: createProposalsModule(proposals, evidence, shutdown, places) } : {}) };
}

export function createApp(options: AppOptions = {}) {
  return createServiceApp(serviceOptions(options));
}
