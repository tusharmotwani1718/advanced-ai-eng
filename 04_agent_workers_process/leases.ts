import type { SQL } from "bun";

export type RunLease = Readonly<{
  run_id: string;
  worker_id: string;
  fence_token: string;
}>;

type ClaimedRun = RunLease & { chat_id: string; created_at: Date; claimed_at: Date; reclaimed: boolean };

export class LeaseLostError extends Error {
  constructor(lease: RunLease) {
    super(`Lost lease for run ${lease.run_id} (fence ${lease.fence_token}).`);
    this.name = "LeaseLostError";
  }
}

export async function claimRun(db: SQL, workerId: string, leaseSeconds: number, runId?: string) {
  const [run] = await db<ClaimedRun[]>`
    WITH candidate AS (
      SELECT run_id, status
      FROM "agent-worker".runs
      WHERE (${runId ?? null}::uuid IS NULL OR run_id = ${runId ?? null}::uuid)
        AND (
          status = 'pending'
          OR (status = 'running' AND (lease_expires_at IS NULL OR lease_expires_at <= clock_timestamp()))
        )
      ORDER BY created_at, run_id
      LIMIT 1
      FOR NO KEY UPDATE SKIP LOCKED
    )
    UPDATE "agent-worker".runs AS run
    SET status = 'running', error = NULL, worker_id = ${workerId},
        lease_expires_at = clock_timestamp() + ${leaseSeconds}::integer * interval '1 second',
        fence_token = run.fence_token + 1
    FROM candidate
    WHERE run.run_id = candidate.run_id
    RETURNING run.run_id, run.worker_id, run.fence_token::text AS fence_token,
              run.chat_id, run.created_at, clock_timestamp() AS claimed_at,
              candidate.status = 'running' AS reclaimed
  `;
  return run;
}

export function renewRunLeases(db: SQL, workerId: string, leases: RunLease[], leaseSeconds: number) {
  const claims = leases.map(({ run_id, fence_token }) => ({ run_id, fence_token }));
  // Evaluate expiration after locking the rows, even if a checkpoint delayed the heartbeat.
  return db<{ run_id: string; fence_token: string }[]>`
    WITH owned AS MATERIALIZED (
      SELECT run.run_id, run.lease_expires_at
      FROM "agent-worker".runs AS run
      JOIN jsonb_to_recordset(${JSON.stringify(claims)}::text::jsonb)
        AS claim(run_id uuid, fence_token bigint)
        ON claim.run_id = run.run_id AND claim.fence_token = run.fence_token
      WHERE run.worker_id = ${workerId} AND run.status = 'running'
      FOR NO KEY UPDATE OF run
    )
    UPDATE "agent-worker".runs AS run
    SET lease_expires_at = clock_timestamp() + ${leaseSeconds}::integer * interval '1 second'
    FROM owned
    WHERE run.run_id = owned.run_id AND owned.lease_expires_at > clock_timestamp()
    RETURNING run.run_id, run.fence_token::text AS fence_token
  `;
}

// Within a checkpoint transaction this lock prevents a takeover until the writes commit.
export async function verifyRunLeaseAndToken(db: SQL, lease: RunLease) {
  const [owned] = await db<{ valid: boolean }[]>`
    WITH owned AS MATERIALIZED (
      SELECT lease_expires_at
      FROM "agent-worker".runs
      WHERE run_id = ${lease.run_id} AND worker_id = ${lease.worker_id}
        AND fence_token = ${lease.fence_token}::text::bigint AND status = 'running'
      FOR NO KEY UPDATE
    )
    SELECT lease_expires_at > clock_timestamp() AS valid FROM owned
  `;
  if (!owned?.valid) {
    throw new LeaseLostError(lease);
  }
}
