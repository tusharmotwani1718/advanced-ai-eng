import { db } from "./db";

export type MessageInput = {
  role: "developer" | "assistant" | "user" | "system";
  content: string;
  run_id: string;
};

export interface DBMessage extends MessageInput {
    id?: string;
    created_at?: string;
}

export async function addMessage(messages: MessageInput[]) {
  messages.map(async (message) => {
    await db`
        INSERT INTO agent_chatbot.messages (
            role,
            content,
            run_id
        )
        VALUES (
            ${message.role},
            ${message.content},
            ${message.run_id}
        )
    `;
  });
}

export async function getMessages() : Promise<DBMessage[]>{
  return await db`
        SELECT role, content, run_id FROM agent_chatbot.messages 
    `;
}
