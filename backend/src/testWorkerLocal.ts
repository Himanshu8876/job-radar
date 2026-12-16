import pool from "./config/db";
import {
    createOrGetActiveMatchGenerationJob,
    startMatchGenerationJobWorker
} from "./services/matchGenerationJobService";

async function main() {
    let stopWorker: (() => Promise<void>) | undefined;

    try {
        const queued = await createOrGetActiveMatchGenerationJob(1);
        if (!queued) throw new Error("Could not create or retrieve a queued job");
console.log("QUEUED JOB:", queued);

        stopWorker = startMatchGenerationJobWorker();

        for (let i = 0; i < 60; i++) {
            await new Promise(resolve => setTimeout(resolve, 1000));

            const result = await pool.query(
                `SELECT id, status, error_message, started_at,
                        completed_at, updated_at, worker_token
                 FROM match_generation_jobs
                 WHERE id = $1`,
                [queued.id]
            );

            const job = result.rows[0];
            console.log("WORKER STATUS:", job.status);

            if (job.status === "completed" || job.status === "failed") {
                console.table([job]);
                break;
            }

            if (i === 59) console.log("Timed out waiting for worker.");
        }
    } catch (error) {
        console.error("WORKER TEST FAILED:", error);
        process.exitCode = 1;
    } finally {
        if (stopWorker) {
            await stopWorker();
        }
        await pool.end();
    }
}

main();
