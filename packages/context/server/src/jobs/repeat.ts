/** Runs a pass on an interval, never overlapping itself. The pass handles its own errors. */
export function createRepeater(pass: () => Promise<void>) {
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;
  let stopped = true;

  function schedule(intervalMs: number) {
    timer = setTimeout(() => {
      running = pass().finally(() => {
        running = undefined;
        if (!stopped) schedule(intervalMs);
      });
    }, intervalMs);
    timer.unref();
  }

  return {
    start(intervalMs: number) { stopped = false; schedule(intervalMs); },
    /** Waits for a pass in progress, so the database can be closed right after. */
    async stop() { stopped = true; clearTimeout(timer); await running; },
  };
}
