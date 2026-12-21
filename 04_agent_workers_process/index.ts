import { runAgent } from "./agent";
import { connectDatabase } from "./database/src/db";
import { createOpenAIClient } from "./openai";

try {
  const prompt = Bun.argv.slice(2).join(" ").trim();
  if (!prompt) {
    throw new Error('Usage: bun run agent "Summarize my demo workspace tasks."');
  }

  const apiKey = Bun.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("Set OPENAI_API_KEY in .env.");
  }

  await using db = connectDatabase();
  const client = createOpenAIClient(apiKey);
  const answer = await runAgent(db, client, prompt, Bun.env.OPENAI_MODEL?.trim() || undefined);
  console.log(answer);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
