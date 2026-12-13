import {db} from "./db"

try {
    const result = await db`
        SELECT
            NOW() AS current_time,
            current_database() AS database,
            current_user AS username,
            version() AS postgres_version;
    `;

    console.log(result);
} catch (error) {
    console.error("Database connection failed:", error);
} finally {
    await db.close();
}