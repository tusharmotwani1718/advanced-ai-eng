import { connectDatabase } from "./db";

try {
  await using db = connectDatabase();
  await db.file(`${import.meta.dir}/../migrations/001_initial.sql`).simple();
  console.log('Applied 001_initial.sql to the "agent-worker" schema.');
} catch (error) {
  console.error("Failed to apply the database migration.", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
