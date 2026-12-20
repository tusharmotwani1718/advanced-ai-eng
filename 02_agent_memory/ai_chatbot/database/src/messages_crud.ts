import { db } from "./db";

export type MessageInput = {
  run_id: string;
  type: "message" | "function_call" | "function_call_output";
  payload: string;
  seq: number;
  status: "in_progress" | "completed" | "incomplete"
  role?: "user" | "assistant" | null,
  content?: string | null,
};

export interface DBMessage extends MessageInput {
    id: string;
    created_at?: string;
}

export async function addMessage(messages: MessageInput[]) {
  await db.begin(async (txn) => {
    messages.map(async (message) => {

      let role = null;
      let content = null;

      if(message.type == "message") {
        role = message.role;
        content = message.content;
      } else if(message.type == "function_call") {
        role = "assistant";
      } else {
        // it is function_call_output
      }



      await txn`
          INSERT INTO agent_chatbot.messages (
              role,
              content,
              run_id,
              seq,
              payload,
              type,
              status
          )
          VALUES (
              ${role},
              ${content},
              ${message.run_id},
              ${message.seq},
              ${message.payload},
              ${message.type},
              ${message.status}
          )
      `;
    });
  })
}

export async function getMessages() : Promise<DBMessage[]>{
  return await db`
        SELECT role, content, type, status FROM agent_chatbot.messages 
    `;
}
