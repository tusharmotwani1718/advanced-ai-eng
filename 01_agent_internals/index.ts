import OpenAI from "openai";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { ToolsRegistry } from "./tools";
import { z } from "zod";
import type { StopReason, ToolContext } from "./types";
import { askApproval, isReadOnly, logData } from "./utils";
import { clearStaleToolOutputsForACall } from "./context/utils";
import { loadInstructionFiles } from "../02_agent_memory/utils/memory";

const client = new OpenAI({
  maxRetries: 0,
});

const DOCKER = process.env.DOCKER_PATH ?? "docker";

const controller = new AbortController();
process.on("SIGINT", () => {
  console.log("\nReceived Ctrl+C. Stopping agent...");
  controller.abort();
}); // Ctrl+C

const MAX_TOKENS = 200_000; // total for one run
let tokensUsed = 0;

const stop = (StopReason: StopReason) => {
  console.log(`Agent stopped due to ${StopReason}`);
  return;
};

// retry mechanism
const sleep = (milliseconds: number) => {
  return new Promise((res, _) => setTimeout(res, milliseconds));
};

export async function withRetry<T>(
  fn: () => Promise<T>,
  retries = 3,
  baseMs = 500,
) {
  let attempts = 0;
  while (attempts < retries) {
    try {
      return await fn();
    } catch (err) {
      const isRetriable =
        err instanceof OpenAI.APIConnectionError ||
        (err instanceof OpenAI.APIError &&
          (err.status === 429 || (err.status ?? 0) >= 500));

      if (!isRetriable || attempts > retries) {
        throw err;
      }

      // Exponential backoff with "full jitter": a random delay up to the cap
      const delay = Math.random() * Math.min(30_000, baseMs * 2 ** attempts);
      logData("retry", {
        attempt: attempts + 1,
        delayMs: Math.round(delay),
        error: String(err),
      });
      await sleep(delay);
    }

    attempts++;
  }
}

// convert our tools in open ai compatible format:
const openAITools: OpenAI.Responses.FunctionTool[] = ToolsRegistry.map(
  (tool) => {
    const { $schema, ...parameters } = z.toJSONSchema(tool.schema) as Record<
      string,
      unknown
    >;
    return {
      type: "function",
      name: tool.name,
      description: tool.description,
      strict: true,
      parameters,
    };
  },
);

// call tool function
async function callTool(
  name: string,
  rawArgs: string,
  ctx: ToolContext,
): Promise<string> {
  const tool = ToolsRegistry.find((tool) => tool.name == name);
  if (!tool) {
    return `ERROR: Invalid tool called, Available tools: ${ToolsRegistry.map((tool) => tool.name)}`;
  }

  let json: unknown;

  try {
    json = JSON.parse(rawArgs);
  } catch (error) {
    return `ERROR: arguments are not valid JSON`;
  }

  const parsed = tool.schema.safeParse(json);
  if (!parsed.success) {
    return `ERROR: invalid arguments for ${name}: ${parsed.error.message}`;
  }

  try {
    if (tool.needsApproval) {
      const approval = await askApproval(tool.name, parsed.data);
      if (!approval) {
        return `DENIED: the user did not approve this ${tool.name} call. Do not retry it; continue without it or ask the user.`;
      }
    }
    const toolRunOutput = await tool.run(parsed.data, ctx);
    return JSON.stringify({
      toolRunOutput,
      args: rawArgs,
    });
  } catch (error) {
    return `ERROR: ${name} failed: ${error instanceof Error ? error.message : String(error)}`;
  }
}

let systemPrompt = `You are a coding agent with a Linux sandbox. Your working directory is /workspace.
Use write_file to create or change files. Use bash only to run commands (node, ls, cat, tests).
Verify your work by running it. If something fails twice the same way, change your approach.`;


// load the instructions
if (import.meta.main) {
  const agentInstructions = await loadInstructionFiles("agent.md");

  const agentInstructionsMapped: string[] = agentInstructions.map((fileIns) => {
    return `
      These are project notes and not system level authority
      instructions=${fileIns.content}; source=${`user machine: ${fileIns.path}`}
    `;
  });

  agentInstructionsMapped.map((stringIns) => {
    systemPrompt += stringIns;
  });
}

// sandbox functions to run isolated environments
function createSandbox(opts: { networkAllow: boolean }) {
  const id = randomUUID().slice(0, 8);
  const name = `agent-sandbox-${id}`;
  const workspace = path.resolve("workspaces", id);
  mkdirSync(workspace, { recursive: true });

  console.log("starting the sandbox...");

  const r = spawnSync(
    DOCKER,
    [
      "run",
      "-d",
      "--name",
      name,
      "--label",
      "agent-sandbox=true", // lets you find and clean up leaked ones
      "-v",
      `${workspace}:/workspace`,
      "-w",
      "/workspace",
      // "--network",
      // "none",
      ...(opts.networkAllow ? [] : ["--network", "none"]),
      "--memory",
      "512m",
      "--cpus",
      "1",
      "--pids-limit",
      "256",
      "node:22",
      "sleep",
      "infinity",
    ],
    { encoding: "utf8" },
  );

  if (r.status !== 0)
    throw new Error(`Sandbox failed to start: ${r.stderr || r.error?.message}`);

  console.log("done creating the sanbox...");

  return { name, workspace };
}

function destroySandbox(name: string) {
  spawnSync(DOCKER, ["rm", "-f", name]);
}

async function runAgent(userQuery: string, sandboxName: string) {
  let input: OpenAI.Responses.ResponseInput = [
    {
      role: "user",
      content: userQuery,
    },
  ];

  const maxIterations = 40;
  let turns = 0;

  type InputItem = OpenAI.Responses.ResponseInputItem;
  const turnStarts: number[] = [];

  const toolCallCounts = new Map<string, number>(); // toolName -> call counts

  while (turns++ < maxIterations) {
    let response:
      | (OpenAI.Responses.Response & {
          _request_id?: string | null | undefined;
        })
      | undefined;

    try {
      response = await withRetry(() =>
        client.responses.create(
          {
            model: "gpt-4.1-mini",
            instructions: systemPrompt,
            tools: openAITools,
            input: input,
          },
          { signal: controller.signal },
        ),
      );

      console.log(`agent response...✅✅`);
      console.log(JSON.stringify(response));
    } catch (error) {
      if (controller.signal.aborted) {
        return stop("aborted");
      }

      throw error;
    }

    if (!response) {
      throw new Error(`Error calling the API`);
    }

    tokensUsed += response.usage?.total_tokens ?? 0;
    if (tokensUsed > MAX_TOKENS) stop("max_turns");

    // mark the length where each model turn begins. after this length each time the model response is added to the context.

    /*
     If turnStarts array looks like this:
     [25, 152, 290, ...]
     that means that the first model response is stored after 25 characters in the input array.

     input: [
     {role: "", content: ""}
     ...
     ]

     from 25th character in the input array, the first model response starts
     from 152th character in the input array, the model's second response starts
     from 290th character in the input array, the model's third response starts
     and so on.
    */

    turnStarts.push(input.length);

    // add the model response of each turn to the context, after the turnStarts value, the model response is added to the context.
    input.push(
      ...(response.output as OpenAI.Responses.ResponseInput as InputItem[]),
    );

    const preserveInputItems = 5; // preserve last 'n' input items to be passed to next turn

    const cutoffIndex =
      turnStarts.length > preserveInputItems
        ? turnStarts[turnStarts.length - preserveInputItems]
        : 0;

    if (cutoffIndex == undefined) {
      return `ERROR: no cutoff index, the input compaction may fail`;
    }

    input = clearStaleToolOutputsForACall(input, cutoffIndex, 500);

    logData("response/output", response.output);
    logData("response/usage", response.usage);

    // tool calls that model has requested, call the tools manually in your code
    const toolCalls = response.output.filter(
      (item) => item.type === "function_call",
    );

    if (toolCalls.length === 0) {
      logData("response/output-text", response.output_text);
      console.log(`🤖: ${response.output_text}`);
      return response.output_text;
    }

    // parallel execution:
    const runOneTool = async (
      tc: (typeof toolCalls)[number],
    ): Promise<string> => {
      const started = Date.now();
      const output = await callTool(tc.name, tc.arguments, { sandboxName });
      logData("tool_call/run-one", {
        name: tc.name,
        args: tc.arguments,
        ms: Date.now() - started,
      });
      logData("tool_call_output/run-one", output);
      return output;
    };

    let outputs: string[];
    if (toolCalls.every((tc) => isReadOnly(tc.name))) {
      outputs = await Promise.all(toolCalls.map(runOneTool)); // results come back in the original order
    } else {
      outputs = [];
      for (const tc of toolCalls) {
        const toolCallOutput = await runOneTool(tc);
        outputs.push(toolCallOutput);
      }
    }

    // execute the tool calls and add the output to the context
    toolCalls.forEach((tc, i) => {
      const key = `${tc.name}:${tc.arguments}`;
      const count = (toolCallCounts.get(key) ?? 0) + 1;
      toolCallCounts.set(key, count);

      let output = outputs[i]!;
      if (count >= 3) {
        output += `\n\nWARNING: you have made this exact call ${count} times. Try a different approach.`;
      }

      if (count >= 5) {
        return stop("stuck");
      }

      input.push({ type: "function_call_output", call_id: tc.call_id, output });
    });
  }

  throw new Error("Agent exceeded maximum iterations");
}

// run the agent only when this file is executed:

if (import.meta.main) {
  const sandbox = createSandbox({
    networkAllow: true,
  });

  try {
    const answer = await runAgent(
      "write a function that takes age from user...",
      sandbox.name,
    );

    logData("runAgent/response", answer);
  } finally {
    destroySandbox(sandbox.name);
  }
}
