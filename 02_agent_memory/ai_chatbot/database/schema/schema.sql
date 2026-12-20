CREATE SCHEMA IF NOT EXISTS agent_chatbot;

CREATE TABLE IF NOT EXISTS agent_chatbot.messages (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    run_id TEXT NOT NULL,

    seq INTEGER NOT NULL,

    payload TEXT NOT NULL,

    type TEXT NOT NULL,

    status TEXT,

    role TEXT, -- optional only required when type == "message"

    content TEXT, -- optional only required when type == "message"

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


CREATE TABLE IF NOT EXISTS agent_chatbot.runs (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    run_id TEXT NOT NULL,

    status TEXT DEFAULT 'QUEUED',

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);