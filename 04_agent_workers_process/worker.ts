import { executeRun } from "./agent";
import { connectDatabase } from "./database/src/db";
import { createOpenAIClient } from "./openai";

const idlePollMs = 1_000;

try {
  const args = Bun.argv.slice(2);
  const resumeId = args[0] === "--resume" ? args[1]?.trim() : undefined;
  if (args.length > 0 && (args.length !== 2 || !resumeId)) {
    throw new Error('Usage: bun run worker [--resume "RUN_ID"]');
  }

  const apiKey = Bun.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("Set OPENAI_API_KEY in .env.");
  }

  await using db = connectDatabase();
  const client = createOpenAIClient(apiKey);

  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  if (resumeId) {
    // in case of resume, no loop, just execute the given run_id
    console.log(await executeRun(db, client, resumeId));
  } else {
    const concurrency = Number(Bun.env.WORKER_CONCURRENCY ?? "1");
    if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
      throw new Error("WORKER_CONCURRENCY must be a positive integer.");
    }

    console.log(`Worker started with ${concurrency} polling slot(s).`);

    // Each loop handles one run at a time. The other loops can advance while it awaits I/O.
    // Multiple slots are multiple polling loops running. Each polling loop handles one run at a time.
    async function runSlot() {
      while (!stopping) {
        const [run] = await db<
          { run_id: string; chat_id: string; created_at: Date; claimed_at: Date }[]
        >`
          UPDATE "agent-worker".runs
          SET status = 'running', error = NULL
          WHERE status = 'pending'
            AND run_id = (
              SELECT run_id
              FROM "agent-worker".runs
              WHERE status = 'pending'
              ORDER BY created_at, run_id
              LIMIT 1
            )
          RETURNING run_id, chat_id, created_at, clock_timestamp() AS claimed_at
        `;
        if (!run) {
          await Bun.sleep(idlePollMs);
          continue;
        }

        // Use the database clock for queue wait and a monotonic timer for execution.
        const queueMs = run.claimed_at.getTime() - run.created_at.getTime();
        console.log(`Running ${run.run_id} | chat=${run.chat_id} | claimed_at=${run.claimed_at.toISOString()} | queue=${queueMs}ms`);
        const started = performance.now();
        try {
          const answer = await executeRun(db, client, run.run_id);
          const executionMs = Math.round(performance.now() - started);
          console.log(
            `Completed ${run.run_id} | chat=${run.chat_id} | completed_at=${new Date().toISOString()}` +
            ` | queue=${queueMs}ms | execution=${executionMs}ms | total=${queueMs + executionMs}ms\n${answer}`,
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          console.error(`Run ${run.run_id} failed. ${message}`);
        }
      }
    }

    const slots = Array.from({ length: concurrency }, () => runSlot());
    try {
      await Promise.all(slots); // starts the loops, the loops keep running and claiming runs
    } finally {
      // A failed claim can reject Promise.all while another slot (loop) is still running.
      stop();
      await Promise.allSettled(slots);
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
