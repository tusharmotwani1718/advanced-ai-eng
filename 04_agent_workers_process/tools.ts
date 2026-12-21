import type { FunctionTool } from "./openai";

const listDemoTasks: FunctionTool = {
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
};

export const openAITools = [listDemoTasks];

export function executeTool(name: string, args: unknown) {
  if (name !== listDemoTasks.name) {
    throw new Error(`Unknown tool: ${name}`);
  }

  if (typeof args !== "object" || args === null || Array.isArray(args) || Object.keys(args).length > 0) {
    throw new Error(`${name} expects an empty arguments object.`);
  }

  return {
    tasks: [
      { source: "Gmail", title: "Reply to the weekly planning email" },
      { source: "Google Sheets", title: "Review the project tracker" },
      { source: "GitHub", title: "Review the open documentation pull request" },
    ],
  };
}
