ALTER TABLE user_profiles
    ADD COLUMN IF NOT EXISTS is_profile_complete BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE user_profiles up
SET is_profile_complete =
        EXISTS (
            SELECT 1
            FROM regexp_split_to_table(COALESCE(up.preferred_roles, ''), ',') role
            WHERE BTRIM(role) <> ''
        )
    AND EXISTS (
            SELECT 1
            FROM regexp_split_to_table(COALESCE(up.preferred_locations, ''), ',') location
            WHERE BTRIM(location) <> ''
        )
    AND up.experience_years IS NOT NULL
    AND up.experience_years::text NOT IN ('NaN', 'Infinity', '-Infinity')
    AND NULLIF(BTRIM(COALESCE(up.degree, '')), '') IS NOT NULL
    AND EXISTS (
        SELECT 1
        FROM user_profile_skills ups
        WHERE ups.user_profile_id = up.id
    );
