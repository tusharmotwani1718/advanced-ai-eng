CREATE SCHEMA IF NOT EXISTS "agent-worker";

CREATE TABLE IF NOT EXISTS "agent-worker".runs (
    run_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT now(),
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'running', 'completed', 'failed')),
    final_output text,
    model text NOT NULL DEFAULT 'gpt-4.1-mini',
    error text
);

CREATE TABLE IF NOT EXISTS "agent-worker".steps (
    run_id uuid NOT NULL REFERENCES "agent-worker".runs (run_id) ON DELETE CASCADE,
    seq integer NOT NULL CHECK (seq >= 0),
    type text NOT NULL CHECK (type IN ('message', 'function_call', 'function_call_output', 'reasoning')),
    payload jsonb NOT NULL,
    PRIMARY KEY (run_id, seq)
);

CREATE TABLE IF NOT EXISTS "agent-worker".tool_calls (
    run_id uuid NOT NULL REFERENCES "agent-worker".runs (run_id) ON DELETE CASCADE,
    call_id text NOT NULL,
    tool text NOT NULL,
    status text NOT NULL DEFAULT 'started' CHECK (status IN ('started', 'finished', 'failed')),
    args jsonb NOT NULL,
    result jsonb,
    started_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (run_id, call_id)
);
