import { db } from "./db";

export type MessageInput = {
  role: "developer" | "assistant" | "user" | "system";
  content: string;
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
            content
        )
        VALUES (
            ${message.role},
            ${message.content}
        )
    
    `;
  });
}

export async function getMessages() : Promise<DBMessage[]>{
  return await db`
        SELECT role, content FROM agent_chatbot.messages 
    `;
}
