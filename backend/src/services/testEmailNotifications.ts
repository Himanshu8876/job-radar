import assert = require("node:assert/strict");
import {
    canSendMatchingCompletionEmail,
} from "./matchGenerationJobService";
import {
    createMatchingCompletionEmailHtml,
    createOtpEmailHtml,
    createPasswordResetOtpEmailHtml,
    createWelcomeEmailHtml,
    createJobMatchEmailHtml,
} from "./emailTemplateService";

assert.equal(
    canSendMatchingCompletionEmail(true, null),
    true
);
assert.equal(
    canSendMatchingCompletionEmail(false, null),
    false
);
assert.equal(
    canSendMatchingCompletionEmail(true, new Date()),
    false
);
assert.equal(
    canSendMatchingCompletionEmail(true, undefined),
    true
);

const zeroMatches = createMatchingCompletionEmailHtml(0);
assert.match(zeroMatches, /no current matches were found/i);
assert.match(zeroMatches, /\/matches/);
assert.match(zeroMatches, /font-family:Arial,Helvetica,sans-serif/);

const newMatches = createMatchingCompletionEmailHtml(3);
assert.match(newMatches, /found 3 new matches/i);

const otp = createOtpEmailHtml("123456");
assert.match(otp, /123456/);
assert.match(otp, /expires in 10 minutes/i);

const resetOtp = createPasswordResetOtpEmailHtml("654321");
assert.match(resetOtp, /654321/);
assert.match(resetOtp, /Password reset verification/);

const welcome = createWelcomeEmailHtml("Alex");
assert.match(welcome, /Hi Alex/);
assert.match(welcome, /\/jobs/);

const jobMatch = createJobMatchEmailHtml([{
    title: "Software Engineer",
    companyName: "Example Co",
    location: "Bangalore",
    workplaceType: "REMOTE",
    score: 92,
    applicationUrl: "https://example.com/jobs/1",
}]);
assert.match(jobMatch, /new job match today/);
assert.match(jobMatch, /Software Engineer/);
assert.match(jobMatch, /Apply Now/);

console.log("Email notification and template tests passed.");
