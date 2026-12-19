import OpenAI from "openai";
import { withRetry } from "../../01_agent_internals/index";
import { logData } from "../../01_agent_internals/utils";
import {
  addMessage,
  getMessages,
} from "../../02_agent_memory/ai_chatbot/database/src/messages_crud";
import {
  addRun,
  getRun,
  getRuns,
  changeRunStats,
  createRunWithTurnFirstMessage
} from "../../02_agent_memory/ai_chatbot/database/src/runs_crud";
import {agentTools} from "./tools"
import { randomUUIDv7 } from "bun";

const client = new OpenAI({
  maxRetries: 0,
});

const systemPrompt = `You are a helpful assistant.`;

const controller = new AbortController();
process.on("SIGINT", () => {
  console.log("\nReceived Ctrl+C. Stopping agent...");
  controller.abort();
}); // Ctrl+C

async function runAgent(userQuery: string) {
  // add the run in the database:
  const run_id = randomUUIDv7();

  await createRunWithTurnFirstMessage({
    run_id,
    status: "QUEUED",
    message: {
        role: "user",
        content: userQuery
    }
  });

  let dbMessages = await getMessages();

  console.log("fetched db messages...");
  console.log(dbMessages);

  let input: OpenAI.Responses.ResponseInput = dbMessages;

  input.push({
    role: "user",
    content: userQuery,
  });


  const maxIterations = 40;
  let turns = 0;

  type InputItem = OpenAI.Responses.ResponseInputItem;
  const turnStarts: number[] = [];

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
            input: input,
            tools: agentTools
          },
          { signal: controller.signal },
        ),
      );

      // console.log(`agent response...✅✅`);
      // console.log(JSON.stringify(response));
    } catch (error) {
      if (controller.signal.aborted) {
        return "agent run aborted";
      }

      throw error;
    }

    if (!response) {
      throw new Error(`Error calling the API`);
    }

    turnStarts.push(input.length);

    // add the model response of each turn to the context, after the turnStarts value, the model response is added to the context.
    input.push(
      ...(response.output as OpenAI.Responses.ResponseInput as InputItem[]),
    );

    addMessage([
      {
        role: "assistant",
        content: response.output_text,
        run_id
      },
    ]);

    const preserveInputItems = 5; // preserve last 'n' input items to be passed to next turn

    const cutoffIndex =
      turnStarts.length > preserveInputItems
        ? turnStarts[turnStarts.length - preserveInputItems]
        : 0;

    if (cutoffIndex == undefined) {
      return `ERROR: no cutoff index, the input compaction may fail`;
    }

    logData("response/output", response.output);
    logData("response/usage", response.usage);

    logData("response/output-text", response.output_text);
    console.log(`🤖: ${response.output_text}`);
    return response.output_text;
  }

  throw new Error("Agent exceeded maximum iterations");
}

await runAgent("hey");
