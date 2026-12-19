import OpenAI from "openai";

async function fetchWeather() {

    console.log("Fetching weather...");

    setTimeout(() => {

    }, 5000);

    return `23 degree Celsius`;
}



async function sendMail() {
    console.log("Sending mail...");

    setTimeout(() => {

    }, 3000);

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