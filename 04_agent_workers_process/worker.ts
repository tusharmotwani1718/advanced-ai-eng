import { executeRun } from "./agent";
import { connectDatabase } from "./database/src/db";
import { claimRun, LeaseLostError, renewRunLeases, type RunLease } from "./leases";
import { createOpenAIClient } from "./openai";

const idlePollMs = 1_000;
const leaseSeconds = 30;
const heartbeatMs = 10_000;

try {
  const args = Bun.argv.slice(2);
  const resumeId = args[0] === "--resume" ? args[1]?.trim() : undefined;
  if (args.length > 0 && (args.length !== 2 || !resumeId)) {
    throw new Error('Usage: bun run worker [--resume "RUN_ID"]');
  }
  const concurrency = Number(Bun.env.WORKER_CONCURRENCY ?? "1");
  if (!resumeId && (!Number.isSafeInteger(concurrency) || concurrency < 1)) {
    throw new Error("WORKER_CONCURRENCY must be a positive integer.");
  }

  const apiKey = Bun.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("Set OPENAI_API_KEY in .env.");
  }

  await using db = connectDatabase();
  const client = createOpenAIClient(apiKey);
  const workerId = crypto.randomUUID();
  const active = new Map<RunLease, AbortController>(); // workers active run slots.

  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);


  // execute claim means the worker has claimed the run, store it in the in memory set of active runs and execute it.
  async function executeClaim(lease: RunLease) {
    const controller = new AbortController();
    active.set(lease, controller);
    try {
      return await executeRun(db, client, lease, controller.signal);
    } finally {
      active.delete(lease);
    }
  }

  async function heartbeat() {
    const leases = [...active.keys()];
    const renewed = await renewRunLeases(db, workerId, leases, leaseSeconds);
    const renewedClaims = new Set(renewed.map((run) => `${run.run_id}.${run.fence_token}`));
    for (const lease of leases) {
      if (!renewedClaims.has(`${lease.run_id}.${lease.fence_token}`)) {
        active.get(lease)?.abort(new LeaseLostError(lease));
        active.delete(lease);
      }
    }
  }

  // One heartbeat renews all active claims. A slow heartbeat cannot overlap the next one.
  let heartbeatInFlight: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (heartbeatInFlight || active.size === 0) return;
    heartbeatInFlight = heartbeat()
      .catch((error) => console.error("Heartbeat failed.", error))
      .finally(() => { heartbeatInFlight = undefined; });
  }, heartbeatMs);

  async function runSlot() {
    while (!stopping) {
      const run = await claimRun(db, workerId, leaseSeconds); // claim any 'pending' run or a 'running' run whose lease is expired.
      if (!run) {
        await Bun.sleep(idlePollMs);
        continue;
      }

      
      const beforeClaimMs = run.claimed_at.getTime() - run.created_at.getTime();
      const beforeClaim = `${run.reclaimed ? "elapsed_before_reclaim" : "queue"}=${beforeClaimMs}ms`;
      console.log(`Running ${run.run_id} | chat=${run.chat_id} | fence=${run.fence_token} | claimed_at=${run.claimed_at.toISOString()} | ${beforeClaim}`);
      const started = performance.now();
      try {
        const answer = await executeClaim(run);
        const executionMs = Math.round(performance.now() - started);
        console.log(
          `Completed ${run.run_id} | chat=${run.chat_id} | completed_at=${new Date().toISOString()}` +
          ` | ${beforeClaim} | execution=${executionMs}ms | total=${beforeClaimMs + executionMs}ms\n${answer}`,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const outcome = error instanceof LeaseLostError ? "stopped" : "failed";
        console.error(`Run ${run.run_id} ${outcome}. ${message}`);
      }
    }
  }

  try {
    if (resumeId) {
      const run = await claimRun(db, workerId, leaseSeconds, resumeId);
      if (run) {
        console.log(await executeClaim(run));
      } else {
        const [saved] = await db<{ status: string; final_output: string | null }[]>`
          SELECT status, final_output FROM "agent-worker".runs WHERE run_id = ${resumeId}
        `;
        if (!saved) throw new Error(`Run ${resumeId} was not found.`);
        if (saved.status !== "completed") {
          throw new Error(`Could not claim run ${resumeId} (${saved.status}). Resume requires a pending run or an expired lease.`);
        }
        if (saved.final_output === null) {
          throw new Error(`Completed run ${resumeId} is missing its final output.`);
        }
        console.log(saved.final_output);
      }
    } else {
      console.log(`Worker ${workerId} started with ${concurrency} polling slot(s).`);
      const slots = Array.from({ length: concurrency }, () => runSlot());
      try {
        await Promise.all(slots);
      } finally {
        // If a claim fails, drain the other slots while their heartbeats keep running.
        stop();
        await Promise.allSettled(slots);
      }
    }
  } finally {
    clearInterval(timer);
    await heartbeatInFlight;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
