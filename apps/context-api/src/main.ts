import { createDatabase, createProposalService } from '@ruple/context-server';
import { runService } from '@ruple/platform-server';
import { serviceOptions } from './app';

// With CONTEXT_DATABASE_URL the business routes are served from ruple_context.
// Without it the service only answers its probes, as the server deployment does until the database is connected.
function options() {
  const url = process.env.CONTEXT_DATABASE_URL;
  if (!url) return serviceOptions();
  const resource = createDatabase(url);
  return serviceOptions({
    proposals: createProposalService(resource.db, { now: () => new Date() }),
    readinessChecks: [() => resource.ready()],
    shutdown: () => resource.close(),
  });
}

void runService(options());
