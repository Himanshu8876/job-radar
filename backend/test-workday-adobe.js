"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const workdayCollector_1 = require("./src/collectors/workdayCollector");
async function testCompany(name, identifier) {
    console.log(`\n========== ${name} ==========`);
    try {
        const collector = new workdayCollector_1.default(identifier);
        const result = await collector.collectJobs();
        console.log(`\n=== ${name} RESULT ===`);
        console.log("Jobs fetched:", result.jobs.length);
        console.log("Collection complete:", result.isComplete);
        console.log("Sample jobs:", result.jobs.slice(0, 5).map((job) => ({
            title: job.title,
            location: job.location,
            applicationUrl: job.applicationUrl,
        })));
    }
    catch (error) {
        console.error(`${name} test failed:`, error);
    }
}
async function main() {
    await testCompany("JLL", "jll/wd1/jllcareers");
    await testCompany("CME Group", "cmegroup/wd1/cme_careers");
}
main().catch(console.error);
