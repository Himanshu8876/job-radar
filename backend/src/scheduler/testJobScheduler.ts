import assert = require("node:assert/strict");
import {
    canSendJobMatchEmail,
    JOB_SCHEDULER_CRON,
    shouldSendJobMatchEmail,
} from "./jobScheduler";

assert.equal(JOB_SCHEDULER_CRON, "0 8 * * 1,4");
assert.equal(canSendJobMatchEmail(true, true, 1), true);
assert.equal(canSendJobMatchEmail(false, true, 1), false);
assert.equal(canSendJobMatchEmail(true, false, 1), false);
assert.equal(canSendJobMatchEmail(true, true, 0), false);

async function test() {
    assert.equal(
        await shouldSendJobMatchEmail(
            17,
            true,
            1,
            async () => false
        ),
        false
    );
    assert.equal(
        await shouldSendJobMatchEmail(
            1,
            true,
            1,
            async () => {
                throw new Error("database unavailable");
            }
        ),
        false
    );
    assert.equal(
        await shouldSendJobMatchEmail(
            1,
            true,
            1,
            async () => true
        ),
        true
    );
}

test().then(() => {
    console.log("Cron schedule test passed");
}).catch((error) => {
    console.error(error);
    process.exit(1);
});
