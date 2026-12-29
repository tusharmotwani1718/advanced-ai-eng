CREATE TABLE IF NOT EXISTS "agent-worker".chats (
    chat_id text PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO "agent-worker".chats (chat_id)
VALUES ('default')
ON CONFLICT (chat_id) DO NOTHING;

ALTER TABLE "agent-worker".runs
    ADD COLUMN IF NOT EXISTS chat_id text NOT NULL DEFAULT 'default'
        REFERENCES "agent-worker".chats (chat_id);

CREATE INDEX IF NOT EXISTS runs_chat_history_idx
    ON "agent-worker".runs (chat_id, created_at, run_id);
