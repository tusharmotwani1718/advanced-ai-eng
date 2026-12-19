import {db} from "./db";


try {
    await db.file("../schema/schema.sql");
    
    console.log("database schema created...");
} catch (error) {
    console.error("failed to run migration.");
    console.error(error);
} finally {
    db.close();
}