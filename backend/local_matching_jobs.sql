INSERT INTO public.user_profile_skills (user_profile_id, skill_id)
SELECT 1, id FROM public.skills
WHERE name IN ('JavaScript', 'React', 'Node.js', 'SQL')
ON CONFLICT DO NOTHING;

INSERT INTO public.jobs
(company_id, source, source_job_id, title, description, location, country,
 experience_min, experience_max, application_url, workplace_type)
VALUES
(1,'greenhouse','test-001','Junior Full Stack Developer','JavaScript React Node.js SQL, 0-1 years','Bangalore','India',0,1,'https://example.com/1','HYBRID'),
(1,'greenhouse','test-002','Frontend Developer','React JavaScript, 0-2 years','Hyderabad','India',0,2,'https://example.com/2','REMOTE'),
(1,'greenhouse','test-003','Backend Developer','Node.js JavaScript SQL, 1-2 years','Bangalore','India',1,2,'https://example.com/3','ONSITE'),
(1,'greenhouse','test-004','Senior Java Engineer','Java Spring Boot, 5+ years','Pune','India',5,8,'https://example.com/4','ONSITE'),
(1,'greenhouse','test-005','Data Analyst','SQL reporting, 0-1 years','Hyderabad','India',0,1,'https://example.com/5','REMOTE')
ON CONFLICT (source, source_job_id) DO NOTHING;
