import { generateMatchesForUser } from "./services/matchingService";
import pool from "./config/db";

(async () => {
    try {
        const result = await generateMatchesForUser(1);
        console.log("MATCHING TEST RESULT:", result);

        const matches = await pool.query(
            `SELECT jm.job_id, j.title, jm.score
             FROM job_matches jm
             JOIN jobs j ON j.id = jm.job_id
             WHERE jm.user_profile_id = $1
             ORDER BY jm.score DESC`,
            [1]
        );

        console.table(matches.rows);
    } catch (error) {
        console.error("MATCHING TEST FAILED:", error);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
})();
