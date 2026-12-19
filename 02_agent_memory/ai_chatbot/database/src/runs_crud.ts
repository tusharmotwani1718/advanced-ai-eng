import { db } from "./db";

export type RunInput = {
  run_id: string;
  status: "queued" | "running" | "finished"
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

export async function getRuns() : Promise<DBRun[]>{
  return await db`
        SELECT run_id, status FROM agent_chatbot.runs 
    `;
}

export async function getRun(run_id: string) {
    return await db  `
        SELECT * from agent_chatbot.runs WHERE run_id = ${run_id}
    `
}