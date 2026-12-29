import type { SQL } from "bun";
import type {
  createOpenAIClient,
  FunctionCall,
  FunctionCallOutput,
  InputItem,
} from "./openai";
import { findTool, openAITools } from "./tools";

const systemPrompt = `You are a demo workspace assistant. Use the tools for sample workspace data
and simulated shop orders. Place a simulated order only when the user asks to order a product.
Tell the user the data is fictional and never claim to have accessed or changed live services.`;
const maxModelRequests = 6;

export async function createRun(
  db: SQL,
  prompt: string,
  model = "gpt-4.1-mini",
  chatId = "default",
) {
  const runId = crypto.randomUUID();

  return db.begin(async (tx) => {
    await tx`
      INSERT INTO "agent-worker".chats (chat_id)
      VALUES (${chatId})
      ON CONFLICT (chat_id) DO NOTHING
    `;
    const [created] = await tx<{ run_id: string; chat_id: string; created_at: Date }[]>`
      INSERT INTO "agent-worker".runs (run_id, chat_id, model, model_turns)
      VALUES (${runId}, ${chatId}, ${model}, 0)
      ON CONFLICT (chat_id) WHERE status IN ('pending', 'running') DO NOTHING
      RETURNING run_id, chat_id, created_at
    `;
    if (!created) {
      throw new Error(`Chat "${chatId}" already has a pending or running run.`);
    }

    await appendStep(tx, runId, 0, {
      type: "message",
      role: "developer",
      content: systemPrompt,
    });
    await appendStep(tx, runId, 1, {
      type: "message",
      role: "user",
      content: prompt,
    });

    return created;
  });
}

export async function executeRun(
  db: SQL,
  client: ReturnType<typeof createOpenAIClient>,
  runId: string,
) {
  const [run] = await db<
    {
      status: string;
      model: string;
      final_output: string | null;
      model_turns: number | null;
    }[]
  >`
    SELECT status, model, final_output, model_turns
    FROM "agent-worker".runs
    WHERE run_id = ${runId}
  `;
  if (!run) {
    throw new Error(`Run ${runId} was not found.`);
  }
  if (run.status === "completed") {
    if (run.final_output === null) {
      throw new Error(`Completed run ${runId} is missing its final output.`);
    }
    return run.final_output;
  }

  // The polling worker has already claimed its run. Manual resume can start a pending or failed run.
  if (run.status !== "running") {
    const [claimed] = await db<{ run_id: string }[]>`
      UPDATE "agent-worker".runs
      SET status = 'running', error = NULL
      WHERE run_id = ${runId} AND status = ${run.status}
      RETURNING run_id
    `;
    if (!claimed) {
      throw new Error(`Cannot start run ${runId}. Its status changed.`);
    }
  }

  try {
    const steps = await db<{ seq: number; payload: InputItem }[]>`
      SELECT seq, payload
      FROM "agent-worker".steps
      WHERE run_id = ${runId}
      ORDER BY seq
    `;
    const instructions = steps[0]?.payload;
    const prompt = steps[1]?.payload;
    if (
      instructions?.type !== "message" ||
      instructions.role !== "developer" ||
      prompt?.type !== "message" ||
      prompt.role !== "user"
    ) {
      throw new Error(
        `Run ${runId} is missing its original instructions or user prompt.`,
      );
    }

    const runItems = steps.slice(1).map(({ payload }) => payload); // every item of the run except the systemPrompt
    const savedCalls = runItems.filter((item) => item.type === "function_call"); // function_call in the plan till now
    const savedResults = new Set(
      runItems
        .filter((item) => item.type === "function_call_output")
        .map((item) => item.call_id),
    ); // function_call_output till now

    // A pending call has no saved output. Its execution may already have started.
    let pendingCalls = savedCalls.filter(
      (call) => !savedResults.has(call.call_id),
    );

    if (
      run.model_turns === null &&
      steps.length > 2 &&
      runItems.at(-1)?.type !== "function_call_output"
    ) {
      // Older code could save partial OpenAI output. A tool row proves it accepted that response.
      const pendingCall = pendingCalls[0];
      if (!pendingCall || !(await findToolCall(db, runId, pendingCall.call_id))) {
        throw new Error(
          `Run ${runId} predates durable checkpoints and its last model response could be incomplete.`,
        );
      }
    }

    const history = await db<{ payload: InputItem }[]>`
      SELECT steps.payload
      FROM "agent-worker".runs AS earlier
      JOIN "agent-worker".steps AS steps ON steps.run_id = earlier.run_id
      JOIN "agent-worker".runs AS current_run ON current_run.run_id = ${runId}
      WHERE earlier.status = 'completed'
        AND earlier.chat_id = current_run.chat_id
        AND (earlier.created_at, earlier.run_id) < (current_run.created_at, current_run.run_id)
        AND steps.payload ->> 'role' IS DISTINCT FROM 'developer'
      ORDER BY earlier.created_at, earlier.run_id, steps.seq
    `;

    const input = [...history.map(({ payload }) => payload), ...runItems];
    let nextSeq = (steps.at(-1)?.seq ?? -1) + 1;
    // In this single-tool-call loop, each saved call represents one non-final model turn.
    let modelTurns = run.model_turns ?? savedCalls.length;

    if (run.model_turns === null) {
      await db`
        UPDATE "agent-worker".runs SET status = 'running', error = NULL, model_turns = ${modelTurns}
        WHERE run_id = ${runId}
      `;
    }

    while (modelTurns < maxModelRequests) {
      // pending calls are either pending tool calls from previous try of same run
      // or pending calls are the tools to be called for function_call returned by the LLM in this try.

      // Resolve each pending call before the next model request.
      for (const call of pendingCalls) {
        const output = await runToolCall(db, runId, call);
        await db.begin(async (tx) => {
          await tx`
            UPDATE "agent-worker".tool_calls SET status = 'finished', result = ${output.output}::text::jsonb
            WHERE run_id = ${runId} AND call_id = ${call.call_id}
          `;
          await appendStep(tx, runId, nextSeq, output);
        });
        nextSeq += 1;
        input.push(output);
      }

      const response = await client.responses.create(
        {
          model: run.model,
          instructions: instructions.content,
          tools: openAITools,
          input,
          store: false,
          parallel_tool_calls: false,
        },
        { signal: AbortSignal.timeout(60_000) },
      );

      if (response.status !== "completed") {
        const detail =
          response.error?.message ??
          response.incomplete_details?.reason ??
          response.status;
        throw new Error(`OpenAI response did not complete: ${detail}`);
      }

      const calls = response.output.filter(
        (item) => item.type === "function_call",
      );
      const text = response.output
        .filter((item) => item.type === "message")
        .flatMap((item) => item.content)
        .map((part) => (part.type === "output_text" ? part.text : part.refusal))
        .join("\n")
        .trim();
      const finalOutput = calls.length === 0 ? text : null;
      if (finalOutput === "") {
        throw new Error(
          "OpenAI returned neither a final message nor a function call.",
        );
      }

      // Add the complete plan steps in the same txn. The next attempt either see the whole plan from previous one or none of it.
      await db.begin(async (tx) => {
        for (const [offset, item] of response.output.entries()) {
          await appendStep(tx, runId, nextSeq + offset, item);
        }
        await tx`
          UPDATE "agent-worker".runs
          SET model_turns = ${modelTurns + 1}, status = ${finalOutput === null ? "running" : "completed"},
              final_output = ${finalOutput}
          WHERE run_id = ${runId}
        `;
      });

      if (finalOutput !== null) {
        return finalOutput;
      }

      nextSeq += response.output.length;
      modelTurns += 1;
      input.push(...response.output);
      pendingCalls = calls;
    }

    throw new Error(`Reached the limit of ${maxModelRequests} model turns.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      await db`
        UPDATE "agent-worker".runs SET status = 'failed', error = ${message}
        WHERE run_id = ${runId} AND status = 'running'
      `;
    } catch (writeError) {
      console.error("Failed to record the run error.", writeError);
    }
    throw error;
  }
}

async function appendStep(
  db: SQL,
  runId: string,
  seq: number,
  item: InputItem,
) {
  await db`
    INSERT INTO "agent-worker".steps (run_id, seq, type, payload)
    VALUES (${runId}, ${seq}, ${item.type}, ${JSON.stringify(item)}::text::jsonb)
  `;
}

async function findToolCall(db: SQL, runId: string, callId: string) {
  const [toolCall] = await db<
    {
      status: "started" | "finished" | "failed";
      args: unknown;
      result: { error?: string } | null;
      reconciliation_key: string | null;
    }[]
  >`
    SELECT status, args, result, reconciliation_key
    FROM "agent-worker".tool_calls
    WHERE run_id = ${runId} AND call_id = ${callId}
  `;
  return toolCall;
}

async function runToolCall(
  db: SQL,
  runId: string,
  call: FunctionCall,
): Promise<FunctionCallOutput> {
  const existing = await findToolCall(db, runId, call.call_id);
  if (existing?.status === "failed") {
    throw new Error(
      existing.result?.error ?? `Tool call ${call.call_id} already failed.`,
    );
  }
  if (existing?.status === "finished") {
    throw new Error(
      `Tool call ${call.call_id} is missing its saved output step.`,
    );
  }

  const tool = findTool(call.name);
  let reconciliationKey = existing?.reconciliation_key ?? null;
  let args = existing?.args;
  if (!existing) {
    try {
      args = JSON.parse(call.arguments);
    } catch {
      args = call.arguments;
    }
    if (tool?.repeatability === "unsafeToRepeat") {
      reconciliationKey = `${runId}.${call.call_id}`;
    }
    await db`
      INSERT INTO "agent-worker".tool_calls (run_id, call_id, tool, args, reconciliation_key)
      VALUES (${runId}, ${call.call_id}, ${call.name}, ${JSON.stringify(args)}::text::jsonb, ${reconciliationKey})
    `;
  }

  const invocation = { db, runId, callId: call.call_id, args, reconciliationKey };
  try {
    if (!tool) {
      throw new Error(`Unknown tool: ${call.name}`);
    }

    let reconciliation;

    // function_call is present, and tool_call row also exists already with the status == "started", then only reconcile. If the tool_call row is not present and is being added now, then the tool is being called for the first time itself.
    if (
      existing?.status === "started" &&
      tool.repeatability === "unsafeToRepeat"
    ) {
      reconciliation = await tool.reconcile(invocation);
      if (
        reconciliation.outcome !== "confirmedExecuted" &&
        reconciliation.outcome !== "confirmedNotExecuted"
      ) {
        // unknown reconciliation output, let the human have a check or confirmation before proceeding further on this tool call
        throw new Error(
          `Outcome of tool call ${call.call_id} is unknown: ${reconciliation.reason}`,
        );
      }
    }

    // if reconciliation found that the tool was executed before, the return the fetched output.
    /*
    otherwise: in both the cases:
    1. reconciliation said tool was not executed
    2. tool is being called for the first time: "tool_call" row is added now.

    we can call the tool safely.
    */
    const result =
      reconciliation?.outcome === "confirmedExecuted"
        ? reconciliation.result
        : await tool.execute(invocation);
    return {
      type: "function_call_output",
      call_id: call.call_id,
      output: JSON.stringify(result),
    };
  } catch (error) {
    // Keep uncertain unsafe calls at started so the next resume reconciles again.
    if (tool?.repeatability === "safeToRepeat" || (!tool && !existing)) {
      const message = error instanceof Error ? error.message : String(error);
      await db`
        UPDATE "agent-worker".tool_calls SET status = 'failed', result = ${JSON.stringify({ error: message })}::text::jsonb
        WHERE run_id = ${runId} AND call_id = ${call.call_id}
      `;
    }
    throw error;
  }
}
