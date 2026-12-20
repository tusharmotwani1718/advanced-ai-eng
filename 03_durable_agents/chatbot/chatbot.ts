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
  createRunWithTurnFirstMessage,
} from "../../02_agent_memory/ai_chatbot/database/src/runs_crud";
import { agentTools, AgentToolsRegistry } from "./tools";
import { randomUUIDv7 } from "bun";
import { ToolsRegistry } from "../../01_agent_internals/tools";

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
      content: userQuery,
    },
  });

  let dbMessages = await getMessages();

  console.log("fetched db messages...");
  console.log(dbMessages);

  let input: OpenAI.Responses.ResponseInput = dbMessages;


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
            tools: agentTools,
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

    // only add the agent response as message when the llm has produced the output response. If the next step is to call a tool, the llm does not produces any output text.
    if(response.output_text.length > 0) {
      await addMessage([
        {
          role: "assistant",
          content: response.output_text,
          run_id,
        },
      ]);
    }

    // Extract requested tool calls
    const toolCalls = response.output.filter(
      (item) => item.type === "function_call",
    );

    // Terminate when no more tool calls are requested
    if (toolCalls.length === 0) {
      console.log(`agent response...🤖`);
      console.log(response.output_text);
      return response.output_text;
    }

    // Execute and await all tool calls
    const toolOutputs = await Promise.all(
      toolCalls.map(async (tc) => {
        const tool = AgentToolsRegistry.find(
          (registeredTool) =>
            registeredTool.name === tc.name,
        );

        if (!tool) {
          throw new Error(
            `Required tool not registered: ${tc.name}`,
          );
        }

        const result = await tool.runFunc();

        return {
          type: "function_call_output" as const,
          call_id: tc.call_id,
          output: result,
        };
      }),
    );

    input.push(...toolOutputs);



  }

  throw new Error("Agent exceeded maximum iterations");
}

await runAgent("can you let me know current weather please?");
