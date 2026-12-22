import type { SQL } from "bun";
import type { FunctionTool } from "./openai";

type ToolInvocation = Readonly<{ db: SQL; runId: string; callId: string; args: unknown }>;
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

const getProducts: ToolDefinition = {
  definition: {
    type: "function",
    name: "get_products",
    description: "List the products and their numeric IDs in the simulated shop.",
    parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
    strict: true,
  },
  repeatability: "safeToRepeat",
  async execute({ db }) {
    const products = await db<{ id: number; name: string }[]>`
      SELECT id, name FROM shop.products ORDER BY id
    `;
    return { products };
  },
};

const orderAProduct: ToolDefinition = {
  definition: {
    type: "function",
    name: "order_a_product",
    description: "Place one simulated order for a product by its numeric ID. This creates an order in the demo shop.",
    parameters: {
      type: "object",
      properties: { id: { type: "integer", description: "The product ID from get_products." } },
      required: ["id"],
      additionalProperties: false,
    },
    strict: true,
  },
  repeatability: "unsafeToRepeat",
  async execute({ db, args }) {
    const id = typeof args === "object" && args !== null && "id" in args ? args.id : undefined;
    if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || id > 2_147_483_647) {
      return { ordered: false, error: "The product ID must be a positive integer in the shop's ID range." };
    }

    // The shop commits this order before the agent commits its tool result.
    const [order] = await db<{ order_id: string; product_id: number }[]>`
      INSERT INTO shop.orders (product_id)
      SELECT id FROM shop.products WHERE id = ${id}
      RETURNING id AS order_id, product_id
    `;
    if (!order) {
      return { ordered: false, error: `Product ${id} does not exist.` };
    }

    return { ordered: true, ...order };
  },
  reconcile() {
    return { outcome: "unknown", reason: "The simulated shop does not have order reconciliation yet." };
  },
};

const tools: ToolDefinition[] = [listDemoTasks, getProducts, orderAProduct];
export const openAITools = tools.map((tool) => tool.definition);

export function findTool(name: string) {
  return tools.find((tool) => tool.definition.name === name);
}
