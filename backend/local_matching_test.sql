BEGIN;

INSERT INTO public.companies (name, website, ats_type, ats_identifier, is_active)
VALUES ('Local Test Company', 'https://example.com', 'greenhouse', 'local-test-company', true)
RETURNING id;

INSERT INTO public.skills (name, aliases)
VALUES
    ('JavaScript', 'JS'),
    ('React', 'React.js'),
    ('Node.js', 'Node'),
    ('SQL', 'PostgreSQL')
ON CONFLICT (name) DO NOTHING;

INSERT INTO public.user_profiles
    (name, email, degree, graduation_year, experience_years, preferred_locations, preferred_roles)
VALUES
    ('Local Test User', 'local-test@example.com', 'B.Tech', 2026, 1.0, 'Bangalore, Hyderabad', 'Software Developer, Full Stack Developer')
RETURNING id;

COMMIT;
