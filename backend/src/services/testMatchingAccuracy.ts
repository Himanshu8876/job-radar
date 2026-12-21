import assert = require("node:assert/strict");
import { extractExperience } from "../collectors/experienceUtils";
import {
    calculateExperienceScore,
    calculateSkillScoreFromCounts,
    calculateSkillScoreFromRows,
} from "./matchingService";
import { extractJobSkills, Skill } from "./skillService";

const britiveDescription = `
<p><strong>What will you need?</strong></p>
<p><strong>Required Skills:</strong></p>
<ul>
<li>Minimum 3 years of relevant work experience in similar roles.</li>
<li>In-depth knowledge of Spring, Spring Boot, Java, REST Web Services,
SQL/NoSQL databases, ELK stack, microservices architecture,
container/Docker technology, CI/CD principles.</li>
</ul>
<p><strong>Nice to Have:</strong></p>
<ul><li>AWS Certified Developer certification is highly desired.</li></ul>
`;

const skills: Skill[] = [
    { id: 1, name: "Java", skillType: "technical", aliases: "" },
    { id: 2, name: "Spring", skillType: "technical", aliases: "" },
    { id: 3, name: "Spring Boot", skillType: "technical", aliases: "" },
    { id: 4, name: "REST API", skillType: "technical", aliases: "REST APIs,REST Web Services" },
    { id: 5, name: "AWS", skillType: "technical", aliases: "" },
];

async function run() {
    const extracted = await extractJobSkills(britiveDescription, skills);
    const requiredNames = extracted.required.map((skill) => skill.name).sort();
    assert.deepEqual(requiredNames, ["Java", "REST API", "Spring", "Spring Boot"]);
    assert.deepEqual(
        extracted.niceToHave.map((skill) => skill.name),
        ["AWS"]
    );

    const missingRequiredRows = extracted.required.map((skill) => ({
        skill_type: "REQUIRED" as const,
        requirement_group: skill.requirementGroup ?? null,
        skill_id: skill.id,
        matched: false,
    }));
    const niceRows = extracted.niceToHave.map((skill) => ({
        skill_type: "NICE_TO_HAVE" as const,
        requirement_group: null,
        skill_id: skill.id,
        matched: true,
    }));
    assert.equal(
        calculateSkillScoreFromRows([...missingRequiredRows, ...niceRows], "SUCCESS"),
        20
    );

    assert.equal(calculateExperienceScore(1.8, 3, undefined), 60);
    assert.deepEqual(
        extractExperience("Minimum 3 years of relevant work experience"),
        { min: 3 }
    );
    assert.deepEqual(
        extractExperience("At least 3 years of experience"),
        { min: 3 }
    );
    assert.deepEqual(
        extractExperience("3+ years of experience"),
        { min: 3 }
    );
    assert.deepEqual(
        extractExperience("2 to 5 years of experience"),
        { min: 2, max: 5 }
    );
    assert.deepEqual(
        extractExperience("Maximum 5 years of experience"),
        { max: 5 }
    );
    assert.deepEqual(
        extractExperience("Recent graduates and entry-level candidates"),
        { min: 0, max: 0 }
    );

    assert.equal(
        calculateSkillScoreFromRows([], "UNKNOWN"),
        0
    );
    assert.equal(
        calculateSkillScoreFromRows([], "SUCCESS_ZERO"),
        100
    );

    const orRows = [
        { skill_type: "REQUIRED" as const, requirement_group: 1, skill_id: 1, matched: true },
        { skill_type: "REQUIRED" as const, requirement_group: 1, skill_id: 2, matched: false },
    ];
    assert.equal(
        calculateSkillScoreFromRows(orRows, "SUCCESS"),
        80
    );

    const andRows = [
        { skill_type: "REQUIRED" as const, requirement_group: null, skill_id: 1, matched: true },
        { skill_type: "REQUIRED" as const, requirement_group: null, skill_id: 2, matched: false },
    ];
    assert.equal(
        calculateSkillScoreFromRows(andRows, "SUCCESS"),
        40
    );

    assert.equal(
        calculateSkillScoreFromCounts({
            totalRequiredSkills: 4,
            matchedRequiredSkills: 0,
            totalNiceToHaveSkills: 1,
            matchedNiceToHaveSkills: 1,
        }, "SUCCESS"),
        20
    );

    console.log("Matching accuracy regression tests passed.");
}

run().catch((error) => {
    console.error(error);
    process.exit(1);
});
