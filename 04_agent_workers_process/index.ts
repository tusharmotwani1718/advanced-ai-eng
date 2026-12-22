import { createRun } from "./agent";
import { connectDatabase } from "./database/src/db";

try {
  const args = Bun.argv.slice(2);
  const prompt = args.join(" ").trim();
  if (args[0] === "--resume") {
    throw new Error('To resume a run, use bun run worker --resume "RUN_ID".');
  }
  if (!prompt) {
    throw new Error('Usage: bun run agent "Summarize my demo workspace tasks."');
  }

  await using db = connectDatabase();
  const runId = await createRun(db, prompt, Bun.env.OPENAI_MODEL?.trim() || undefined);
  console.log(`Queued run ${runId}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
