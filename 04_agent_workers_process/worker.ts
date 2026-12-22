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
    console.log(await executeRun(db, client, resumeId));
  } else {
    console.log("Worker started. Waiting for pending runs.");

    while (!stopping) {
      const [run] = await db<{ run_id: string }[]>`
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
        RETURNING run_id
      `;
      if (!run) {
        await Bun.sleep(idlePollMs);
        continue;
      }

      console.log(`Running ${run.run_id}`);
      try {
        const answer = await executeRun(db, client, run.run_id);
        console.log(`Completed ${run.run_id}\n${answer}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Run ${run.run_id} failed. ${message}`);
      }
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
