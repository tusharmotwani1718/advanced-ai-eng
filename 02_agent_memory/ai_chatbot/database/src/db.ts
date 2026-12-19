import {SQL} from "bun";
import dotenv from "dotenv";

dotenv.config({
    path: "../../.env"
})

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
    throw new Error("DATABASE_URL is missing");
}

export const db = new SQL({
    url: databaseUrl,
    max: 5,
    idleTimeout: 30,
    connectionTimeout: 10,
    maxLifetime: 3600,
    prepare: false
})