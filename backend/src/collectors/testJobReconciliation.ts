import assert = require("node:assert/strict");
import { JobCollector } from "./jobCollector";
import { NormalizedJob } from "./types";
import {
    getMissingJobKeysForCompany,
    runCollector,
} from "./collectorRunner";

function job(sourceJobId: string): NormalizedJob {
    return {
        source: "greenhouse",
        sourceJobId,
        title: `Job ${sourceJobId}`,
        description: "",
        applicationUrl: `https://example.test/jobs/${sourceJobId}`,
    };
}

async function test() {
    const completeCollector: JobCollector = {
        collectJobs: async () => ({
            jobs: [job("present"), job("new")],
            isComplete: true,
        }),
    };

    let saved: NormalizedJob[] | undefined;
    let closedIds: NormalizedJob[] | undefined;
    const completeResult = await runCollector(
        10,
        completeCollector,
        "Complete Company",
        {
            bulkSaveJobs: async (_companyId, jobs) => {
                saved = jobs;
                return { totalJobs: 2, newJobs: 1, updatedJobs: 1 };
            },
            markMissingJobsAsClosed: async (_companyId, jobs) => {
                closedIds = jobs;
                return 1;
            },
        }
    );
    assert.equal(completeResult.closedJobs, 1);
    assert.deepEqual(saved?.map((item) => item.sourceJobId), ["present", "new"]);
    assert.deepEqual(closedIds?.map((item) => item.sourceJobId), ["present", "new"]);

    const existingJobs = [
        { companyId: 10, source: "greenhouse", sourceJobId: "present", closedAt: null },
        { companyId: 10, source: "greenhouse", sourceJobId: "missing", closedAt: null },
        { companyId: 20, source: "greenhouse", sourceJobId: "other-company", closedAt: null },
    ];
    assert.deepEqual(
        getMissingJobKeysForCompany(10, existingJobs, [job("present")]),
        [JSON.stringify(["greenhouse", "missing"])]
    );

    const partialCollector: JobCollector = {
        collectJobs: async () => ({
            jobs: [job("partial")],
            isComplete: false,
        }),
    };
    let partialSaveCalled = false;
    let partialCloseCalled = false;
    const partialResult = await runCollector(
        10,
        partialCollector,
        "Partial Company",
        {
            bulkSaveJobs: async () => {
                partialSaveCalled = true;
                return { totalJobs: 0, newJobs: 0, updatedJobs: 0 };
            },
            markMissingJobsAsClosed: async () => {
                partialCloseCalled = true;
                return 0;
            },
        }
    );
    assert.equal(partialResult.totalJobs, 0);
    assert.equal(partialSaveCalled, false);
    assert.equal(partialCloseCalled, false);

    const failedCollector: JobCollector = {
        collectJobs: async () => {
            throw new Error("upstream unavailable");
        },
    };
    let failedSaveCalled = false;
    let failedCloseCalled = false;
    await assert.rejects(
        runCollector(10, failedCollector, "Failed Company", {
            bulkSaveJobs: async () => {
                failedSaveCalled = true;
                return { totalJobs: 0, newJobs: 0, updatedJobs: 0 };
            },
            markMissingJobsAsClosed: async () => {
                failedCloseCalled = true;
                return 0;
            },
        }),
        /upstream unavailable/
    );
    assert.equal(failedSaveCalled, false);
    assert.equal(failedCloseCalled, false);

    const paginatedFeed = [job("page-1"), job("page-2"), job("page-2")];
    const deduplicatedKeys = new Set(
        paginatedFeed.map((item) =>
            JSON.stringify([item.source, item.sourceJobId])
        )
    );
    assert.equal(deduplicatedKeys.size, 2);

    const reappearingExisting = [
        { companyId: 10, source: "greenhouse", sourceJobId: "old-job", closedAt: new Date("2026-01-01") },
    ];
    assert.deepEqual(
        getMissingJobKeysForCompany(10, reappearingExisting, [job("old-job")]),
        []
    );
    assert.deepEqual(
        getMissingJobKeysForCompany(10, reappearingExisting, []),
        []
    );
}

test().then(() => {
    console.log("Job reconciliation tests passed");
}).catch((error) => {
    console.error(error);
    process.exit(1);
});
