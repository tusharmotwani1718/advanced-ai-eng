import { connectDatabase } from "./db";

try {
  await using db = connectDatabase();
  for (const migration of [
    "001_initial.sql",
    "002_model_turns.sql",
    "003_shop.sql",
    "004_order_reconciliation.sql",
    "005_chats.sql",
    "006_one_active_run_per_chat.sql",
    "007_run_leases.sql",
  ]) {
    await db.file(`${import.meta.dir}/../migrations/${migration}`).simple();
    console.log(`Applied ${migration}.`);
  }
} catch (error) {
  console.error("Failed to apply the database migration.", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
