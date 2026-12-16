import pool from "./config/db";
import { generateMatchesForUser } from "./services/matchingService";

async function main() {
    try {
        const result = await pool.query(`
            INSERT INTO jobs (
                company_id, source, source_job_id, title, description,
                location, country, experience_min, experience_max,
                application_url, workplace_type
            )
            SELECT
                1,
                'greenhouse',
                'scale-test-1k-' || n,
                CASE
                    WHEN n % 3 = 0 THEN 'Full Stack Developer'
                    WHEN n % 3 = 1 THEN 'Frontend Developer'
                    ELSE 'Backend Developer'
                END,
                'JavaScript React Node.js SQL software developer role, 0-2 years experience.',
                CASE WHEN n % 2 = 0 THEN 'Bangalore' ELSE 'Hyderabad' END,
                'India', 0, 2,
                'https://example.com/scale-test-1k/' || n,
                'REMOTE'
            FROM generate_series(1, 1000) AS n
            ON CONFLICT (source, source_job_id) DO NOTHING
            RETURNING id
        `);

        console.log("New synthetic jobs:", result.rowCount);

        const started = Date.now();
        const matching = await generateMatchesForUser(1);

        console.log("MATCHING RESULT:", matching);
        console.log(
            "TOTAL TIME:",
            ((Date.now() - started) / 1000).toFixed(2),
            "seconds"
        );

        const counts = await pool.query(`
            SELECT COUNT(*) AS total_matches
            FROM job_matches
            WHERE user_profile_id = 1
        `);

        console.log("TOTAL SAVED MATCHES:", counts.rows[0].total_matches);
    } finally {
        await pool.end();
    }
}

main().catch(error => {
    console.error("SCALE TEST FAILED:", error);
    process.exitCode = 1;
});
