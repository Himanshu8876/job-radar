import { extractExperience } from "../collectors/experienceUtils";
import assert = require("node:assert/strict");

const tests = [
    "Fresh graduates are welcome to apply.",
    "This is an entry-level position.",
    "Candidates should have 0-2 years of experience.",
    "Candidates should have 1–3 years of experience.",
    "Requires 2 to 5 years of experience.",
    "Requires 3+ years of experience.",
    "Candidates must have at least 2 years of experience.",
    "Candidates should have 2 years of experience.",
    "Software Engineering Technical Leader (12-15 years)",
    "Requires 12-15 yrs experience.",
    "Minimum 12+ YOE.",
    "No experience requirement mentioned here."
];

for (const text of tests) {
    console.log(text);
    console.log(extractExperience(text));
    console.log("--------------------");
}

assert.deepEqual(
    extractExperience("Software Engineering Technical Leader (12-15 years)"),
    { min: 12, max: 15 }
);
assert.deepEqual(
    extractExperience("Requires 12-15 yrs experience."),
    { min: 12, max: 15 }
);
assert.deepEqual(
    extractExperience("Minimum 12+ YOE."),
    { min: 12 }
);
assert.deepEqual(
    extractExperience("No experience requirement mentioned here."),
    {}
);