import { executeRun, runAgent } from "./agent";
import { connectDatabase } from "./database/src/db";
import { createOpenAIClient } from "./openai";

try {
  const args = Bun.argv.slice(2);
  const runId = args[0] === "--resume" ? args[1]?.trim() : undefined;
  const prompt = args.join(" ").trim();
  if (args[0] === "--resume" && (!runId || args.length !== 2)) {
    throw new Error('Usage: bun run agent --resume "RUN_ID"');
  }

  const apiKey = Bun.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("Set OPENAI_API_KEY in .env.");
  }

  await using db = connectDatabase();
  const client = createOpenAIClient(apiKey);

  if (!prompt) {
    const pending_runs = await db<
      {
        run_id: string;
      }[]
    >`
    SELECT run_id
   FROM "agent-worker".runs
   WHERE status = "pending"
 `;
    if (!pending_runs) {
      throw new Error(
        `no pending runs to continue, please pass a prompt to start a new run`,
      );
    }

    for (const run of pending_runs) {
      await executeRun(db, client, run.run_id);
    }
  }

  const answer = runId
    ? await executeRun(db, client, runId)
    : await runAgent(
        db,
        client,
        prompt,
        Bun.env.OPENAI_MODEL?.trim() || undefined,
      );
  console.log(answer);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
