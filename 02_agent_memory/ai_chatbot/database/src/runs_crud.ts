import { db } from "./db";

export type RunInput = {
  run_id: string;
  status: "QUEUED" | "RUNNING" | "FINISHED";
  message?: {
    role: "user";
    content: string;
  };
};

export interface DBRun extends RunInput {
  id?: string;
  created_at?: string;
}

export async function addRun(run: RunInput) {
  await db`
    INSERT INTO agent_chatbot.runs (
        run_id,
        status
    )
    VALUES (
        ${run.run_id},
        ${run.status}
    )

`;
}

export async function createRunWithTurnFirstMessage(run: RunInput) {

    if(!run.message) {
        throw new Error(`user message is required to start a run`)
    }

  await db.begin(async (txn) => {
    const [created_run] = await txn`
    INSERT INTO agent_chatbot.runs (
        run_id,
        status
    )
    VALUES (
        ${run.run_id},
        ${run.status}
    )
`;

    

    await txn`
            INSERT INTO agent_chatbot.messages (
            role,
            content,
            run_id,
            type
        )
        VALUES (
            ${run.message?.role},
            ${run.message?.content},
            ${run.run_id},
            message
        )
        `;

    return created_run;
  });
}

export async function getRuns(): Promise<DBRun[]> {
  return await db`
        SELECT run_id, status FROM agent_chatbot.runs 
    `;
}

export async function getRun(run_id: string) {
  return await db`
        SELECT * from agent_chatbot.runs WHERE run_id = ${run_id}
    `;
}

export async function changeRunStats({ run_id, status }: RunInput) {
  await db`
        ALTER TABLE agent_chatbot.runs
        SET status = ${status} WHERE run_id = ${run_id}
    `;
}
