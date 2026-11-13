import {
  createBriefingService, createDatabase, createDeliveryJob, createEvidenceService, createExternalRetentionJob, createHttpAutomationClient, createJudgmentJob,
  createPlaceService, createProposalService, createStoredRoutes, createTmapClient, DELIVERY_INTERVAL_MS, EXTERNAL_RETENTION_INTERVAL_MS, judgeSubject,
  judgmentIntervalMs, judgmentOptions,
} from '@ruple/context-server';
import { runService } from '@ruple/platform-server';
import { serviceOptions } from './app';

// With CONTEXT_DATABASE_URL the business routes are served from ruple_context.
// Without it the service only answers its probes, as the server deployment does until the database is connected.
function options() {
  const url = process.env.CONTEXT_DATABASE_URL;
  if (!url) return serviceOptions();
  const resource = createDatabase(url, process.env.CONTEXT_DATABASE_MAX_CONNECTIONS);
  const clock = { now: () => new Date() };
  // CONTEXT_COMMUTE_LEAVING=on offers "when you leave home" on commute cards; off until track B accepts it.
  const job = createJudgmentJob(resource.db, clock, judgeSubject, judgmentOptions(process.env.CONTEXT_COMMUTE_LEAVING));
  const intervalMs = judgmentIntervalMs(process.env.CONTEXT_JUDGMENT_INTERVAL_SECONDS);
  if (intervalMs) job.start(intervalMs);
  // Approved proposals reach track B only when its address is given; until then they wait in the outbox.
  const automationUrl = process.env.CONTEXT_AUTOMATION_URL;
  const delivery = automationUrl ? createDeliveryJob(resource.db, createHttpAutomationClient(automationUrl, fetch, process.env.CONTEXT_SERVICE_TOKEN), clock) : undefined;
  delivery?.start(DELIVERY_INTERVAL_MS);
  // TMAP answers are short-lived by its terms, so this runs whether or not a key is set.
  const retention = createExternalRetentionJob(resource.db, clock);
  retention.start(EXTERNAL_RETENTION_INTERVAL_MS);
  // Without a key the briefing and search answer "not configured"; the rest of the service is unaffected.
  const routes = createStoredRoutes(resource.db, createTmapClient(process.env.TMAP_APP_KEY), clock);
  return serviceOptions({
    proposals: createProposalService(resource.db, clock),
    evidence: createEvidenceService(resource.db, clock),
    places: createPlaceService(resource.db, clock),
    briefing: createBriefingService(resource.db, routes, clock),
    readinessChecks: [() => resource.ready()],
    shutdown: async () => { await job.stop(); await delivery?.stop(); await retention.stop(); await resource.close(); },
  });
}

void runService(options());
