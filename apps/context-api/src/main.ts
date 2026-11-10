import {
  createDatabase, createDeliveryJob, createEvidenceService, createHttpAutomationClient, createJudgmentJob, createPlaceService,
  createProposalService, DELIVERY_INTERVAL_MS, judgmentIntervalMs,
} from '@ruple/context-server';
import { runService } from '@ruple/platform-server';
import { serviceOptions } from './app';

// With CONTEXT_DATABASE_URL the business routes are served from ruple_context.
// Without it the service only answers its probes, as the server deployment does until the database is connected.
function options() {
  const url = process.env.CONTEXT_DATABASE_URL;
  if (!url) return serviceOptions();
  const resource = createDatabase(url);
  const clock = { now: () => new Date() };
  const job = createJudgmentJob(resource.db, clock);
  const intervalMs = judgmentIntervalMs(process.env.CONTEXT_JUDGMENT_INTERVAL_SECONDS);
  if (intervalMs) job.start(intervalMs);
  // Approved proposals reach track B only when its address is given; until then they wait in the outbox.
  const automationUrl = process.env.CONTEXT_AUTOMATION_URL;
  const delivery = automationUrl ? createDeliveryJob(resource.db, createHttpAutomationClient(automationUrl), clock) : undefined;
  delivery?.start(DELIVERY_INTERVAL_MS);
  return serviceOptions({
    proposals: createProposalService(resource.db, clock),
    evidence: createEvidenceService(resource.db, clock),
    places: createPlaceService(resource.db, clock),
    readinessChecks: [() => resource.ready()],
    shutdown: async () => { await job.stop(); await delivery?.stop(); await resource.close(); },
  });
}

void runService(options());
