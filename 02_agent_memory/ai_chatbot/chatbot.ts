import OpenAI from "openai";
import { withRetry } from "../../01_agent_internals/index";
import { logData } from "../../01_agent_internals/utils";
import {
  addMessage,
  getMessages,
} from "../ai_chatbot/database/src/messages_crud";

const client = new OpenAI({
  maxRetries: 0,
});

const systemPrompt = ``;

const controller = new AbortController();
process.on("SIGINT", () => {
  console.log("\nReceived Ctrl+C. Stopping agent...");
  controller.abort();
}); // Ctrl+C

async function runAgent(userQuery: string) {
  let dbMessages = await getMessages();

  console.log("fetched db messages...");
  console.log(dbMessages);

  let input: OpenAI.Responses.ResponseInput = dbMessages;

  input.push({
    role: "user",
    content: userQuery,
  });

  addMessage([
    {
      role: "user",
      content: userQuery,
    },
  ]);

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

    addMessage([
      {
        role: "assistant",
        content: response.output_text,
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

await runAgent("can you give me some books recommendations?");
