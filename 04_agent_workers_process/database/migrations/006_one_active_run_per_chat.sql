CREATE UNIQUE INDEX IF NOT EXISTS runs_one_active_per_chat_idx
    ON "agent-worker".runs (chat_id)
    WHERE status IN ('pending', 'running');
