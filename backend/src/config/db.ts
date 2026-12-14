import dotenv = require("dotenv");
import { Pool, PoolClient } from "pg";

dotenv.config();

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL?.includes("localhost")
    || process.env.DATABASE_URL?.includes("127.0.0.1")
    ? false
    : { rejectUnauthorized: false },
});

pool.on("error", (error) => {
    const errorCode =
        "code" in error && typeof error.code === "string"
            ? error.code
            : "unknown";
    console.error(
        `[${new Date().toISOString()}] PostgreSQL pool client error ` +
        `(code: ${errorCode}): ${error.message}`
    );
});

const checkedOutClientErrorHandlers = new WeakMap<
    PoolClient,
    (error: Error) => void
>();

pool.on("acquire", (client) => {
    const errorHandler = (error: Error) => {
        const errorCode =
            "code" in error && typeof error.code === "string"
                ? error.code
                : "unknown";
        console.error(
            `[${new Date().toISOString()}] Checked-out PostgreSQL client error ` +
            `(code: ${errorCode}): ${error.message}`
        );
    };

    checkedOutClientErrorHandlers.set(client, errorHandler);
    client.on("error", errorHandler);
});

pool.on("release", (_error, client) => {
    const errorHandler =
        checkedOutClientErrorHandlers.get(client);
    if (errorHandler) {
        client.removeListener("error", errorHandler);
        checkedOutClientErrorHandlers.delete(client);
    }
});

export default pool;