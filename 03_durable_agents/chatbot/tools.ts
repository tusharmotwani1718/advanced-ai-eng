import OpenAI from "openai";

async function fetchWeather() {

    console.log("Fetching weather...");

    await new Promise((resolve) => {
        setTimeout(resolve, 5000);
    })

    return `23 degree Celsius`;
}



async function sendMail() {
    console.log("Sending mail...");

    await new Promise((resolve) => {
        setTimeout(resolve, 3000);
    })

    return `mail sent...`;
}


export const agentTools : OpenAI.Responses.FunctionTool[] = [
    {
        name: "fetchWeatherTool",
        parameters: {},
        strict: false,
        type: "function",
        description: "tool to fetch weather details" 
    },
    {
        name: "sendMailTool",
        parameters: {},
        strict: false,
        type: "function",
        description: "tool to send mail" 
    }
]


type AgentTool = {
    name: string;
    runFunc: () => Promise<string>;
};

export const AgentToolsRegistry: AgentTool[] = [
    {
        name: "fetchWeatherTool",
        runFunc: fetchWeather
    },
    {
        name: "sendMailTool",
        runFunc: sendMail
    }
];