# Workspace agent

The Bun CLI queues prompts in Supabase Postgres. A separate Bun worker executes the runs and saves the model's conversation items via Bun SQL. The sample tools use fictional workspace and shop data.

## Run the demo

Fill in the ignored `.env` file. If it is missing, copy `.env.example` to `.env`.

- `DATABASE_URL` is the full Postgres URI from **Connect** in the Supabase dashboard. Choose **Session pooler** if you need IPv4. Replace the password placeholder, percent-encode reserved characters in the password, and add `sslmode=require` to the URI's query parameters. [Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres)
- `OPENAI_API_KEY` is your OpenAI API key. The local client sends requests with Bun's `fetch`. [OpenAI quickstart](https://developers.openai.com/api/docs/quickstart)
- `OPENAI_MODEL` is optional. The requested default is `gpt-4.1-mini`, which OpenAI has scheduled to shut down on January 14, 2027. [OpenAI deprecation schedule](https://developers.openai.com/api/docs/deprecations)

```bash
bun install
bun run db:check
bun run db:migrate
bun run worker
```

In another terminal, submit prompts. Each command prints the queued run ID and exits. The worker prints the answer when it completes the run.

```bash
bun run agent "Use list_demo_tasks and summarize my demo workspace tasks."
bun run agent "Which of those tasks involves a pull request?"
```

The worker starts one polling loop by default. Set `WORKER_CONCURRENCY=2` in `.env` to allow two runs in flight in the same process. Each loop claims the oldest eligible run and awaits its completion before claiming another. An idle loop checks again after one second. Press Ctrl+C to stop polling and let active runs finish before the worker exits.

Match `Queued`, `Running`, and `Completed` logs by chat and run ID. The first claim reports `queue`, the time from creation to claim. A takeover reports `elapsed_before_reclaim`, which also includes the elapsed time during earlier attempts. `execution` measures the current attempt, and `total` adds it to the time before that attempt. All durations are in milliseconds, and timestamps are in UTC.

## Chats

Prompts without `--chat` use the `default` chat, which also contains all runs created before the chats migration. Pass a chat ID to start a separate conversation or continue an existing one. The first submission for a new ID creates its chat.

```bash
bun run agent --chat shopping "List the demo shop products."
bun run agent --chat workspace "Summarize my demo workspace tasks."
bun run agent --chat shopping "Which product is a cable?"
```

Postgres enforces one `pending` or `running` run per chat through a partial unique index. If a chat already has an active run, the CLI rejects the new prompt. You can submit to another chat while you wait.

The executor loads earlier completed runs from the current run's chat in chronological order, then appends the current run's own steps. Manual resume reads the chat from the saved run ID.

## Simulated shop

The shop migration creates a separate `shop` schema and seeds three products. `get_products` reads the catalog. Each new `order_a_product` call creates one simulated order and returns its ID.

```bash
bun run db:migrate
bun run agent "Use get_products to list the demo shop products."
bun run agent "Place one simulated order for product ID 1."
```

The agent saves the reconciliation key `run_id.call_id` before starting the order. The order insert commits separately from the agent's tool-result checkpoint. If the process stops between those commits, resume looks up the key and returns the original order ID. If a keyed order is missing, this exercise assumes the previous insert has settled and allows another attempt. The shop's unique key still limits each call to one order. An older call that started without a key pauses with an unknown outcome.

## Leases and recovery

Stop workers running older code before starting workers with migration `007`. Existing `running` rows without a lease become eligible for recovery by the new workers.

Each claim lasts 30 seconds and increments the run's `fence_token`. One heartbeat every 10 seconds renews all active claims in a worker. It checks the worker ID, fence token, and deadline for each run. A late heartbeat cannot renew an expired claim. Postgres supplies the clock for both claims and renewals.

The polling worker can claim a `pending` run or take over a `running` run whose lease has expired. It keeps the same run ID and resumes from saved checkpoints. The fence check and checkpoint writes share a short database transaction. If a stale attempt already sent a tool request, reconciliation and the shop's unique key still handle the external result.

## Resume a run by ID

Manual resume can claim a `pending` run or an expired `running` run. A run with a live lease stays with its current worker. A completed run returns its saved answer. `Failed` runs are terminal in this version.

```bash
bun run worker --resume "RUN_ID_FROM_TERMINAL"
```

The executor loads the original prompt, instructions, model, and saved steps. It matches saved calls and results by `call_id`. A missing result means the executor handles the saved call first, using the same tool-call row if it already exists. A saved result goes straight into the next model request.

The read-only tools can repeat a call left at `started`. For runs created before the resume migration, the executor resumes from checkpoints it can verify and reports an error if the last saved model response could be incomplete.

## What gets written

1. The CLI creates a `pending` run and records the instructions and user prompt in `steps` in one transaction. The worker claims the run by changing its status to `running` before execution.
2. `client.responses.create()` sends the instructions, tool definition, and conversation. The agent commits all items from a completed response together with the `model_turns` count. That count preserves the six-turn limit across restarts. When the model asks for a function call, the Bun process executes it and sends back a `function_call_output` with the same `call_id`. [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling)
3. `tool_calls` records the execution. The agent commits `started` before running the tool, then commits `finished` and the `function_call_output` step together. When the model returns a final message, the agent commits that message and marks the run `completed` in the same transaction.

`steps` is the ordered conversation. Its primary key `(run_id, seq)` makes sequence numbers unique within each run. `tool_calls` answers execution questions such as which function was invoked, with which arguments, and what it returned. It uses `(run_id, call_id)` to match the model's request to the corresponding execution.

The agent uses `store: false` and sends the conversation history on each request. This keeps the conversation visible in Postgres and avoids relying on an OpenAI response ID for the next turn. The requests grow as the conversation gets longer. [OpenAI conversation state](https://developers.openai.com/api/docs/guides/conversation-state)

A process crash between the two tool transactions can leave a row at `started` even if the tool returned. Postgres can commit the database records together, but it cannot include an external tool's side effect in that transaction. A stopped run stays `running` until a worker takes over its expired lease.

## Inspect a run

Copy the run ID printed by the CLI and use it in the Supabase SQL editor. The hyphen in the schema name requires double quotes around `"agent-worker"`.

```sql
SELECT chat_id, status, worker_id, lease_expires_at, fence_token,
       model, model_turns, final_output, error
FROM "agent-worker".runs
WHERE run_id = '<run-id>';

SELECT seq, type, payload
FROM "agent-worker".steps
WHERE run_id = '<run-id>'
ORDER BY seq;

SELECT call_id, tool, status, args, result, started_at, reconciliation_key
FROM "agent-worker".tool_calls
WHERE run_id = '<run-id>'
ORDER BY started_at;
```

A successful tool run typically shows `message → message → function_call → function_call_output → message`. The first two messages are the developer instructions and the user prompt.

Run `bun run typecheck` to check the TypeScript.
