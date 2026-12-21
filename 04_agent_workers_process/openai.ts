export type InputMessage = {
  type: "message";
  role: "developer" | "user";
  content: string;
};

export type FunctionCall = {
  type: "function_call";
  call_id: string;
  name: string;
  arguments: string;
};

export type FunctionCallOutput = {
  type: "function_call_output";
  call_id: string;
  output: string;
};

type OutputMessage = {
  type: "message";
  role: "assistant";
  content: Array<{ type: "output_text"; text: string } | { type: "refusal"; refusal: string }>;
};

type ResponseOutput = OutputMessage | FunctionCall | { type: "reasoning" };
export type InputItem = InputMessage | ResponseOutput | FunctionCallOutput;

export type FunctionTool = {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  strict: boolean;
};

type ResponsesRequest = {
  model: string;
  instructions: string;
  tools: FunctionTool[];
  input: InputItem[];
  store: boolean;
  parallel_tool_calls: boolean;
};

type ResponsesResult = {
  status: string;
  output: ResponseOutput[];
  error?: { message: string } | null;
  incomplete_details?: { reason: string } | null;
};

export function createOpenAIClient(apiKey: string) {
  return {
    responses: {
      async create(body: ResponsesRequest, { signal }: { signal: AbortSignal }): Promise<ResponsesResult> {
        const response = await fetch("https://api.openai.com/v1/responses", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal,
        });

        if (!response.ok) {
          const problem = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
          const detail = problem?.error?.message ?? response.statusText;
          throw new Error(`OpenAI HTTP ${response.status}: ${detail}`);
        }

        return await response.json() as ResponsesResult;
      },
    },
  };
}
