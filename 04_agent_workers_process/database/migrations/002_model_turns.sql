ALTER TABLE "agent-worker".runs
    ADD COLUMN IF NOT EXISTS model_turns integer CHECK (model_turns >= 0);
