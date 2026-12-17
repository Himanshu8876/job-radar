import assert = require("node:assert/strict");
import {
    calculateEducationScore,
    calculateExperienceScore,
    calculateLocationScore,
    calculateRoleScore,
} from "./matchingService";

assert.equal(
    calculateLocationScore(null, "Bangalore"),
    0
);

assert.equal(
    calculateLocationScore(undefined, "Bangalore"),
    0
);

assert.equal(
    calculateLocationScore("  ", "Bangalore"),
    0
);

assert.equal(
    calculateLocationScore("Bangalore", null),
    0
);

assert.equal(
    calculateLocationScore("Bangalore", " "),
    0
);

assert.equal(
    calculateLocationScore("Bangalore", "Bengaluru, Karnataka"),
    100
);

assert.equal(calculateExperienceScore(null, 3), 0);
assert.equal(calculateExperienceScore(undefined, 3), 0);
assert.equal(calculateRoleScore(null, "Software Engineer"), 0);
assert.equal(calculateRoleScore("Software Engineer", null), 0);
assert.equal(calculateEducationScore(null, "Requires B.Tech degree"), 0);

console.log("Location score tests passed");
