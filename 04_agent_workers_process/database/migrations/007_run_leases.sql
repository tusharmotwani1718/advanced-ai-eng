ALTER TABLE "agent-worker".runs
    ADD COLUMN IF NOT EXISTS worker_id uuid,
    ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz,
    ADD COLUMN IF NOT EXISTS fence_token bigint NOT NULL DEFAULT 0 CHECK (fence_token >= 0);
