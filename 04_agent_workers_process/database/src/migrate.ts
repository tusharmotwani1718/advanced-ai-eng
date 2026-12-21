import { connectDatabase } from "./db";

try {
  await using db = connectDatabase();
  for (const migration of ["001_initial.sql", "002_model_turns.sql"]) {
    await db.file(`${import.meta.dir}/../migrations/${migration}`).simple();
    console.log(`Applied ${migration} to the "agent-worker" schema.`);
  }
} catch (error) {
  console.error("Failed to apply the database migration.", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
