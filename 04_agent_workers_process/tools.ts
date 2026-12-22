import type { FunctionTool } from "./openai";

type ToolInvocation = Readonly<{ runId: string; callId: string; args: unknown }>;
type ToolResult = Record<string, unknown>;

type ReconciliationResult =
  | { outcome: "confirmedExecuted"; result: ToolResult }
  | { outcome: "confirmedNotExecuted" }
  | { outcome: "unknown"; reason: string };

export type ToolDefinition = {
  definition: FunctionTool;
  execute(invocation: ToolInvocation): ToolResult | Promise<ToolResult>;
} & (
  | { repeatability: "safeToRepeat"; reconcile?: never }
  | {
      repeatability: "unsafeToRepeat";
      // Inspect the original invocation without repeating its side effect. only needed when tool is unsafeToRepeat.
      reconcile(invocation: ToolInvocation): ReconciliationResult | Promise<ReconciliationResult>;
    }
);

const listDemoTasks: ToolDefinition = {
  definition: {
    type: "function",
    name: "list_demo_tasks",
    description: "List sample workspace tasks from Gmail, Google Sheets, and GitHub. The data is fictional.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
    strict: true,
  },
  repeatability: "safeToRepeat",
  execute({ args }) {
    if (
      typeof args !== "object" ||
      args === null ||
      Array.isArray(args) ||
      Object.keys(args).length > 0
    ) {
      throw new Error(`${listDemoTasks.definition.name} expects an empty arguments object.`);
    }

    return {
      tasks: [
        { source: "Gmail", title: "Reply to the weekly planning email" },
        { source: "Google Sheets", title: "Review the project tracker" },
        { source: "GitHub", title: "Review the open documentation pull request" },
      ],
    };
  },
};

const tools: ToolDefinition[] = [listDemoTasks];
export const openAITools = tools.map((tool) => tool.definition);

export function findTool(name: string) {
  return tools.find((tool) => tool.definition.name === name);
}
