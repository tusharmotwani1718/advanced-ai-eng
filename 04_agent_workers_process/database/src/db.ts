import { SQL } from "bun";

export function connectDatabase() {
  const url = Bun.env.DATABASE_URL;
  if (!url) {
    throw new Error("Set DATABASE_URL in .env to your Supabase Postgres connection string.");
  }

  return new SQL({
    url,
    max: 5,
    idleTimeout: 30,
    connectionTimeout: 10,
    maxLifetime: 3600,
    prepare: false,
  });
}
