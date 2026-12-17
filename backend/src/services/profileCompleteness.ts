import pool from "../config/db";

export interface ProfileForCompleteness {
    preferred_roles?: string | null;
    preferred_locations?: string | null;
    experience_years?: number | string | null;
    degree?: string | null;
    has_skills?: boolean;
}

export interface ProfileCompletenessResult {
    isComplete: boolean;
    missingFields: string[];
}

function hasText(value: unknown): boolean {
    return typeof value === "string" && value.trim().length > 0;
}

function hasCommaSeparatedText(value: unknown): boolean {
    return typeof value === "string"
        && value.split(",").some((item) => item.trim().length > 0);
}

export function validateProfileCompleteness(
    profile: ProfileForCompleteness
): ProfileCompletenessResult {
    const missingFields: string[] = [];

    if (!hasCommaSeparatedText(profile.preferred_roles)) {
        missingFields.push("Preferred roles");
    }
    if (!hasCommaSeparatedText(profile.preferred_locations)) {
        missingFields.push("Preferred locations");
    }
    if (
        profile.experience_years === null ||
        profile.experience_years === undefined ||
        !Number.isFinite(Number(profile.experience_years))
    ) {
        missingFields.push("Experience");
    }
    if (!hasText(profile.degree)) {
        missingFields.push("Degree");
    }
    if (!profile.has_skills) {
        missingFields.push("Skills");
    }

    return {
        isComplete: missingFields.length === 0,
        missingFields,
    };
}

export async function recalculateProfileCompleteness(
    userProfileId: number
): Promise<ProfileCompletenessResult> {
    const result = await pool.query(
        `SELECT
            up.preferred_roles,
            up.preferred_locations,
            up.experience_years,
            up.degree,
            EXISTS (
                SELECT 1
                FROM user_profile_skills ups
                WHERE ups.user_profile_id = up.id
            ) AS has_skills
         FROM user_profiles up
         WHERE up.id = $1`,
        [userProfileId]
    );

    if (result.rows.length === 0) {
        return {
            isComplete: false,
            missingFields: ["Profile"],
        };
    }

    const validation = validateProfileCompleteness({
        preferred_roles: result.rows[0].preferred_roles,
        preferred_locations: result.rows[0].preferred_locations,
        experience_years: result.rows[0].experience_years,
        degree: result.rows[0].degree,
        has_skills: Boolean(result.rows[0].has_skills),
    });

    await pool.query(
        `UPDATE user_profiles
         SET is_profile_complete = $1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [validation.isComplete, userProfileId]
    );

    return validation;
}
