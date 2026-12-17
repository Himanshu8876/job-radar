import assert = require("node:assert/strict");
import { validateProfileCompleteness } from "./profileCompleteness";
import {
    calculateEducationScore,
    calculateExperienceScore,
    calculateLocationScore,
    calculateRoleScore,
    isProfileEligibleForMatching,
} from "./matchingService";
import {
    hasOwnField,
    normalizeNullableNumber,
    normalizeNullableText,
} from "./profileUpdate";

const complete = validateProfileCompleteness({
    preferred_roles: "Software Engineer",
    preferred_locations: "Bangalore",
    experience_years: 3,
    degree: "B.Tech",
    has_skills: true,
});
assert.equal(complete.isComplete, true);
assert.deepEqual(complete.missingFields, []);

const incomplete = validateProfileCompleteness({
    preferred_roles: null,
    preferred_locations: " ",
    experience_years: null,
    degree: undefined,
    has_skills: false,
});
assert.equal(incomplete.isComplete, false);
assert.deepEqual(incomplete.missingFields, [
    "Preferred roles",
    "Preferred locations",
    "Experience",
    "Degree",
    "Skills",
]);

for (const value of [" ,", " , ", ","]) {
    const commaOnly = validateProfileCompleteness({
        preferred_roles: value,
        preferred_locations: value,
        experience_years: 3,
        degree: "B.Tech",
        has_skills: true,
    });
    assert.equal(commaOnly.isComplete, false);
    assert.deepEqual(commaOnly.missingFields, [
        "Preferred roles",
        "Preferred locations",
    ]);
}

const partialLists = validateProfileCompleteness({
    preferred_roles: "Developer, ",
    preferred_locations: " ,Remote,",
    experience_years: 3,
    degree: "B.Tech",
    has_skills: true,
});
assert.equal(partialLists.isComplete, true);

for (const value of [null, undefined, "", "   "]) {
    const emptyValue = validateProfileCompleteness({
        preferred_roles: value,
        preferred_locations: value,
        experience_years: 3,
        degree: "B.Tech",
        has_skills: true,
    });
    assert.equal(emptyValue.isComplete, false);
}

assert.equal(isProfileEligibleForMatching(true), true);
assert.equal(isProfileEligibleForMatching(false), false);
assert.equal(isProfileEligibleForMatching(null), false);

const profile1 = {
    id: 1,
    isProfileComplete: true,
};
const profile17 = {
    id: 17,
    isProfileComplete: false,
};

assert.equal(
    isProfileEligibleForMatching(profile1.isProfileComplete),
    true
);
assert.equal(
    isProfileEligibleForMatching(profile17.isProfileComplete),
    false
);

assert.equal(calculateExperienceScore(null, 3), 0);
assert.equal(calculateLocationScore(null, "Bangalore"), 0);
assert.equal(calculateLocationScore("Bangalore", null), 0);
assert.equal(calculateRoleScore(null, "Software Engineer"), 0);
assert.equal(calculateEducationScore(null, "Requires B.Tech"), 0);

assert.equal(normalizeNullableText(null), null);
assert.equal(normalizeNullableText(""), null);
assert.equal(normalizeNullableText("   "), null);
assert.equal(normalizeNullableText(" Bangalore "), "Bangalore");
assert.equal(normalizeNullableNumber(null), null);
assert.equal(normalizeNullableNumber(""), null);
assert.equal(normalizeNullableNumber("3"), 3);
assert.equal(hasOwnField({ degree: null }, "degree"), true);
assert.equal(hasOwnField({ name: "Test" }, "degree"), false);

const afterClearingDegree = validateProfileCompleteness({
    preferred_roles: "Developer",
    preferred_locations: "Remote",
    experience_years: 3,
    degree: normalizeNullableText(""),
    has_skills: true,
});
assert.equal(afterClearingDegree.isComplete, false);
assert.deepEqual(afterClearingDegree.missingFields, ["Degree"]);

console.log("Profile completeness tests passed");
