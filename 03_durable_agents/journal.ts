// journal log maintained for logs to make the agent sessions durable and resumable
type DurableJournalEntry = {
  runId: string;
  callId: string;
  tool: string;
  args: unknown;
  effectClass:
    | "read"
    | "idempotent"
    | "deterministic"
    | "keyed"
    | "verifiable"
    | "unknown";
  idempotencyKey?: string;
  marker?: string;
  preState?: string;
  expectedPost?: string;
  startedAt: number;
  status: "started" | "finished" | "unknown";
  result?: unknown;
  resolvedVia?: "ran" | "code-verify" | "llm-verify" | "human";
};


/*
Fields:

-> run_id: generated at the client before the LLM run starts. any retry is only when the run fails mid-processing. a task failure means a run has failed.
-> call_id: tool_call id for the tools that are proposed by the LLM on the first turn of giving it the task. this get stored with the db messages, this is like storing the intent the LLM proposed at the very first try, on retry the same calls are picked and retried.
-> tool and args: tool that was to be called with the arguments
-> effectClass: nature of the tool execution, depends on the tool.
-> idempotencyKey?: optional, for the execution providers which support idempotency
-> marker?: optional, for those providers which don't support idempotency, we send our custom marker key to verify whether the execution was made or not. Like email, send a marker key: `${run_id}.${call_id}` in the header of the mail `X-header-marker`, while retry the llm can check whether the marker key header is present with the same value, if yes, then the execution was successful and no need to retry.
If there is no idempotency support at the service provider, the marker acts for checking the status of tool execution. If the service provides idempotency, there is no need for marker.


### for edit tools:
-> preState: hash of the state of the resource that was to be edited by the tool before, we run the tool. 
-> expectedPost: hash of the state of the resource that should be after the edited tool will run.

We save these both things before running the edit tool for the first time so that, in the retry, the resource current hash could be matched with the preState and expectedPost, if it matches with preState, then the edit tool wasn't successful or executed, and if it matches the postStateHash, the edit tool call was successful.

Suppose we want to edit a file "config.json", we want to make the port as "8000" from "3000".

callId: call_2     tool: edit
args: { path: "config.json", old: "3000", new: "8080" }
effectClass: deterministic
recon: { preState: "a1f3…", expectedPost: "9c2e…" }

Before acting, you hash the file as it is (a1f3…), compute the edited content in memory, and hash that too (9c2e…). Both go in the journal, then you write the file. On resume you hash the file again. It matches 9c2e… (done), a1f3… (never happened, run it), or neither (someone changed it, so ask).
*/