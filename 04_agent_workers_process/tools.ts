import type { SQL } from "bun";
import type { FunctionTool } from "./openai";

type ToolInvocation = Readonly<{
  db: SQL;
  runId: string;
  callId: string;
  args: unknown;
  reconciliationKey: string | null;
}>;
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

type ShopOrder = { order_id: string; product_id: number };

function getProductId(args: unknown) {
  const id = typeof args === "object" && args !== null && "id" in args ? args.id : undefined;
  if (typeof id === "number" && Number.isInteger(id) && id > 0 && id <= 2_147_483_647) {
    return id;
  }
}

async function findShopOrder(db: SQL, reconciliationKey: string) {
  const [order] = await db<ShopOrder[]>`
    SELECT id AS order_id, product_id
    FROM shop.orders
    WHERE reconciliation_key = ${reconciliationKey}
  `;
  return order;
}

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
  async execute({ db, args, reconciliationKey }) {
    const id = getProductId(args);
    if (id === undefined) {
      return { ordered: false, error: "The product ID must be a positive integer in the shop's ID range." };
    }
    if (!reconciliationKey) {
      throw new Error("A reconciliation key is required to place a simulated order.");
    }

    // The shop commits this order before the agent commits its tool result.
    const [insertedOrder] = await db<ShopOrder[]>`
      INSERT INTO shop.orders (product_id, reconciliation_key)
      SELECT id, ${reconciliationKey} FROM shop.products WHERE id = ${id}
      ON CONFLICT (reconciliation_key) DO NOTHING
      RETURNING id AS order_id, product_id
    `;
    const order = insertedOrder ?? await findShopOrder(db, reconciliationKey);
    if (!order) {
      return { ordered: false, error: `Product ${id} does not exist.` };
    }
    if (order.product_id !== id) {
      throw new Error("The order's reconciliation key belongs to a different product.");
    }

    return { ordered: true, ...order };
  },
  async reconcile({ db, args, reconciliationKey }) {
    if (!reconciliationKey) {
      return { outcome: "unknown", reason: "This call started before order reconciliation keys were recorded." };
    }

    const order = await findShopOrder(db, reconciliationKey);
    if (!order) {
      // This exercise assumes the earlier insert has settled before resume.
      return { outcome: "confirmedNotExecuted" };
    }
    if (order.product_id !== getProductId(args)) {
      return { outcome: "unknown", reason: "The saved key points to a different product." };
    }

    return { outcome: "confirmedExecuted", result: { ordered: true, ...order } };
  },
};

const tools: ToolDefinition[] = [listDemoTasks, getProducts, orderAProduct];
export const openAITools = tools.map((tool) => tool.definition);

export function findTool(name: string) {
  return tools.find((tool) => tool.definition.name === name);
}
