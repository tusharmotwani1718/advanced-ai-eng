import {db} from "./db";

export type MessageInput = { 
    role: "developer" | "assistant" | "user" | "system",
    content: string
}



export async function addMessage(message: MessageInput) {
    await db`
        INSERT INTO agent_chatbot.messages (
            role,
            content
        )
        VALUES (
            ${message.role},
            ${message.content}
        )
    
    `
}


export async function getMessages() {
    return await db`
        SELECT * FROM agent_chatbot.messages
    `
}