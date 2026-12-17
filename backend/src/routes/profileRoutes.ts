import express = require("express");
import pool from "../config/db";
import {
    authenticateToken,
    AuthRequest,
} from "../middleware/authMiddleware";
import {
    recalculateProfileCompleteness,
    validateProfileCompleteness,
} from "../services/profileCompleteness";
import {
    hasOwnField,
    normalizeNullableNumber,
    normalizeNullableText,
} from "../services/profileUpdate";

const router = express.Router();

/**
 * GET /profiles
 *
 * Get all profiles.
 *
 * Kept as-is for now.
 */
router.get("/", async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT
                up.id AS user_profile_id,
                up.name,
                up.email,
                up.degree,
                up.graduation_year,
                up.experience_years,
                up.preferred_locations,
                up.preferred_roles,
                up.resume_url,
                up.is_profile_complete,
                s.name AS skill_name
            FROM user_profiles up
            LEFT JOIN user_profile_skills ups
                ON up.id = ups.user_profile_id
            LEFT JOIN skills s
                ON ups.skill_id = s.id
            ORDER BY up.id, s.id
        `);

        if (result.rows.length === 0) {
            return res.json([]);
        }

        const profilesMap = new Map<number, any>();

        for (const row of result.rows) {
            if (!profilesMap.has(row.user_profile_id)) {
                profilesMap.set(row.user_profile_id, {
                    user_profile_id: row.user_profile_id,
                    name: row.name,
                    email: row.email,
                    degree: row.degree,
                    graduation_year: row.graduation_year,
                    experience_years: row.experience_years,
                    preferred_locations: row.preferred_locations,
                    preferred_roles: row.preferred_roles,
                    resume_url: row.resume_url,
                    is_profile_complete: row.is_profile_complete,
                    skills: [],
                });
            }

            if (row.skill_name !== null) {
                profilesMap
                    .get(row.user_profile_id)
                    .skills.push(row.skill_name);
            }
        }

        res.json(Array.from(profilesMap.values()));

    } catch (error) {
        console.error("Error fetching profiles:", error);

        res.status(500).json({
            message: "Failed to fetch profiles",
        });
    }
});


/**
 * GET /profiles/:id
 *
 * Get one profile with skills.
 *
 * Protected by JWT.
 */
router.get(
    "/:id",
    authenticateToken,
    async (req: AuthRequest, res) => {
        try {
            const profileId = Number(req.params.id);
            const authenticatedUserId = req.user?.userId;

            if (Number.isNaN(profileId)) {
                return res.status(400).json({
                    message: "Invalid profile ID",
                });
            }

            if (!authenticatedUserId) {
                return res.status(401).json({
                    message: "Unauthorized",
                });
            }

            /*
             * For now user ID and profile ID are treated as the
             * same identifier.
             */
            if (profileId !== authenticatedUserId) {
                return res.status(403).json({
                    message: "You are not allowed to access this profile",
                });
            }

            const result = await pool.query(
                `
                SELECT
                    up.id AS user_profile_id,
                    up.name,
                    up.email,
                    up.degree,
                    up.graduation_year,
                    up.experience_years,
                    up.preferred_locations,
                    up.preferred_roles,
                    up.resume_url,
                    up.is_profile_complete,
                    s.name AS skill_name
                FROM user_profiles up
                LEFT JOIN user_profile_skills ups
                    ON up.id = ups.user_profile_id
                LEFT JOIN skills s
                    ON ups.skill_id = s.id
                WHERE up.id = $1
                ORDER BY s.id
                `,
                [profileId]
            );

            if (result.rows.length === 0) {
                return res.status(404).json({
                    message: "Profile not found",
                });
            }

            const firstRow = result.rows[0];

            const profile = {
                user_profile_id: firstRow.user_profile_id,
                name: firstRow.name,
                email: firstRow.email,
                degree: firstRow.degree,
                graduation_year: firstRow.graduation_year,
                experience_years: firstRow.experience_years,
                preferred_locations: firstRow.preferred_locations,
                preferred_roles: firstRow.preferred_roles,
                resume_url: firstRow.resume_url,
                is_profile_complete: firstRow.is_profile_complete,
                skills: result.rows
                    .map((row) => row.skill_name)
                    .filter((skill) => skill !== null),
            };

            res.json(profile);

        } catch (error) {
            console.error("Error fetching profile:", error);

            res.status(500).json({
                message: "Failed to fetch profile",
            });
        }
    }
);


/**
 * POST /profiles
 *
 * Create a new profile.
 *
 * Protected by JWT.
 */
router.post(
    "/",
    authenticateToken,
    async (req: AuthRequest, res) => {
        try {
            const authenticatedUserId = req.user?.userId;

            if (!authenticatedUserId) {
                return res.status(401).json({
                    message: "Unauthorized",
                });
            }

            const {
                name,
                email,
                degree,
                graduation_year,
                experience_years,
                preferred_locations,
                preferred_roles
            } = req.body;

            if (!name || !email) {
                return res.status(400).json({
                    message: "name and email are required",
                });
            }

            /*
             * A user should not create a profile for another user.
             */
            if (String(email).trim().toLowerCase() !== req.user?.email.toLowerCase()) {
                return res.status(403).json({
                    message: "Profile email must match authenticated user",
                });
            }

            const existingProfile = await pool.query(
                `SELECT id FROM user_profiles WHERE id = $1`,
                [authenticatedUserId]
            );

            if (existingProfile.rows.length > 0) {
                return res.status(409).json({
                    message: "Profile already exists",
                });
            }

            const completeness = validateProfileCompleteness({
                preferred_roles,
                preferred_locations,
                experience_years: experience_years ?? 0,
                degree,
                has_skills: false,
            });

            const result = await pool.query(
    `INSERT INTO user_profiles (
        id,
        name,
        email,
        degree,
        graduation_year,
        experience_years,
        preferred_locations,
        preferred_roles,
        is_profile_complete
    )
    OVERRIDING SYSTEM VALUE
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    RETURNING *`,
                [
                    authenticatedUserId,
                    name,
                    email,
                    degree,
                    graduation_year,
                    experience_years ?? 0,
                    preferred_locations,
                    preferred_roles,
                    completeness.isComplete
                ]
            );

            res.status(201).json({
                message: "Profile created successfully",
                profile: result.rows[0],
            });

        } catch (error: any) {
            console.error("Error creating profile:", error);

            if (error.code === "23505") {
                return res.status(409).json({
                    message: "A profile with this email already exists",
                });
            }

            res.status(500).json({
                message: "Failed to create profile",
            });
        }
    }
);


/**
 * PUT /profiles/:id
 *
 * Update profile preferences/details.
 *
 * Protected by JWT.
 */
router.put(
    "/:id",
    authenticateToken,
    async (req: AuthRequest, res) => {
        try {
            const profileId = Number(req.params.id);
            const authenticatedUserId = req.user?.userId;

            if (Number.isNaN(profileId)) {
                return res.status(400).json({
                    message: "Invalid profile ID",
                });
            }

            if (!authenticatedUserId) {
                return res.status(401).json({
                    message: "Unauthorized",
                });
            }

            if (profileId !== authenticatedUserId) {
                return res.status(403).json({
                    message: "You are not allowed to update this profile",
                });
            }

            const {
                name,
                email,
                degree,
                graduation_year,
                experience_years,
                preferred_locations,
                preferred_roles
            } = req.body;

            const result = await pool.query(
                `UPDATE user_profiles
                 SET
                    name = CASE
                        WHEN $9 THEN COALESCE($1::VARCHAR(255), name)
                        ELSE name
                    END,
                    email = CASE
                        WHEN NOT $14 THEN email
                        WHEN EXISTS (
                            SELECT 1
                            FROM user_profiles existing_profile
                            WHERE existing_profile.email = $2::VARCHAR(255)
                              AND existing_profile.id <> $8
                        ) THEN email
                        ELSE COALESCE($2::VARCHAR(255), email)
                    END,
                    degree = CASE WHEN $10 THEN $3::VARCHAR(255) ELSE degree END,
                    graduation_year = CASE WHEN $11 THEN $4::INTEGER ELSE graduation_year END,
                    experience_years = CASE WHEN $12 THEN COALESCE($5::NUMERIC(3,1), 0) ELSE experience_years END,
                    preferred_locations = CASE WHEN $13 THEN $6::TEXT ELSE preferred_locations END,
                    preferred_roles = CASE WHEN $15 THEN $7::TEXT ELSE preferred_roles END,
                    updated_at = CURRENT_TIMESTAMP
                 WHERE id = $8
                 RETURNING *`,
                [
                    hasOwnField(req.body, "name") ? normalizeNullableText(name) : null,
                    hasOwnField(req.body, "email") ? normalizeNullableText(email) : null,
                    hasOwnField(req.body, "degree") ? normalizeNullableText(degree) : null,
                    hasOwnField(req.body, "graduation_year") ? normalizeNullableNumber(graduation_year) : null,
                    hasOwnField(req.body, "experience_years") ? normalizeNullableNumber(experience_years) : null,
                    hasOwnField(req.body, "preferred_locations") ? normalizeNullableText(preferred_locations) : null,
                    hasOwnField(req.body, "preferred_roles") ? normalizeNullableText(preferred_roles) : null,
                    profileId,
                    hasOwnField(req.body, "name"),
                    hasOwnField(req.body, "degree"),
                    hasOwnField(req.body, "graduation_year"),
                    hasOwnField(req.body, "experience_years"),
                    hasOwnField(req.body, "preferred_locations"),
                    hasOwnField(req.body, "email"),
                    hasOwnField(req.body, "preferred_roles")
                ]
            );

            if (result.rows.length === 0) {
                return res.status(404).json({
                    message: "Profile not found",
                });
            }

            const completeness =
                await recalculateProfileCompleteness(profileId);
            const updatedProfile = {
                ...result.rows[0],
                is_profile_complete: completeness.isComplete,
            };

            res.json({
                message: "Profile updated successfully",
                profile: updatedProfile,
            });

        } catch (error: any) {
            console.error("Error updating profile:", error);

            if (error.code === "23505") {
                return res.status(409).json({
                    message: "A profile with this email already exists",
                });
            }

            res.status(500).json({
                message: "Failed to update profile",
            });
        }
    }
);


export = router;