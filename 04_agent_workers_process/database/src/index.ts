import { connectDatabase } from "./db";

try {
  await using db = connectDatabase();
  const result = await db`
    SELECT
      now() AS current_time,
      current_database() AS database,
      current_user AS username,
      version() AS postgres_version
  `;

  console.log(result);
} catch (error) {
  console.error("Database connection failed.", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
