import { createRun } from "./agent";
import { connectDatabase } from "./database/src/db";

try {
  const args = Bun.argv.slice(2);
  const hasChatOption = args[0] === "--chat";
  const chatId = hasChatOption ? args[1]?.trim() : undefined;
  const prompt = args.slice(hasChatOption ? 2 : 0).join(" ").trim();
  if (args[0] === "--resume") {
    throw new Error('To resume a run, use bun run worker --resume "RUN_ID".');
  }
  if (!prompt || (hasChatOption && !chatId)) {
    throw new Error('Usage: bun run agent [--chat CHAT_ID] "Your prompt"');
  }

  await using db = connectDatabase();
  const run = await createRun(db, prompt, Bun.env.OPENAI_MODEL?.trim() || undefined, chatId);
  console.log(`Queued run ${run.run_id} | chat=${run.chat_id} | queued_at=${run.created_at.toISOString()}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
