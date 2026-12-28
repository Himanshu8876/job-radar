
import fs = require("fs");
import path = require("path");
import { parse } from "csv-parse/sync";
import LeverCollector from "../collectors/lever/leverCollector";

interface Company {
    name: string;
    ats_identifier: string;
}

async function main() {
    const csvPath = path.join(
        __dirname,
        "../data/new-lever-companies.csv"
    );

    const rows = parse(
        fs.readFileSync(csvPath, "utf-8"),
        {
            columns: true,
            skip_empty_lines: true,
            trim: true,
        }
    ) as Company[];

    console.log(`Testing ${rows.length} Lever companies...\n`);

    const results = [];

    for (const company of rows) {
        console.log(`\n========== ${company.name} ==========`);

        try {
            const collector = new LeverCollector(
                company.ats_identifier.trim()
            );

            const result = await collector.collectJobs();

            const indiaJobs = result.jobs.filter((job) => {
                const location = [
                    job.location || "",
                    job.country || "",
                ].join(" ").toLowerCase();

                return (
                    /\bindia\b/.test(location) ||
                    /\bindian\b/.test(location)
                );
            });

            const eligible =
                result.isComplete && indiaJobs.length > 0;

            results.push({
                name: company.name,
                identifier: company.ats_identifier,
                totalJobs: result.jobs.length,
                indiaJobs: indiaJobs.length,
                isComplete: result.isComplete,
                eligible,
            });

            console.log(
                `RESULT: ${eligible ? "ELIGIBLE" : "NOT ELIGIBLE"}`
            );
            console.log(`Total jobs: ${result.jobs.length}`);
            console.log(`India jobs: ${indiaJobs.length}`);
            console.log(`Complete: ${result.isComplete}`);

        } catch (error) {
            console.error(`FAILED: ${company.name}`, error);

            results.push({
                name: company.name,
                identifier: company.ats_identifier,
                totalJobs: 0,
                indiaJobs: 0,
                isComplete: false,
                eligible: false,
            });
        }
    }

    const outputPath = path.join(
        __dirname,
        "../../lever-validation-results.json"
    );

    fs.writeFileSync(
        outputPath,
        JSON.stringify(results, null, 2)
    );

    console.log("\n========== FINAL SUMMARY ==========");
    console.log(`Tested: ${results.length}`);
    console.log(
        `Eligible: ${results.filter(r => r.eligible).length}`
    );
    console.log(
        `Not eligible: ${results.filter(r => !r.eligible).length}`
    );
    console.log(`Report: ${outputPath}`);
}

main().catch(console.error);
