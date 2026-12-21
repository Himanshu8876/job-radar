ALTER TABLE match_generation_jobs
    ADD COLUMN IF NOT EXISTS completion_email_attempted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS completion_email_sent_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS match_generation_jobs_completion_email_pending
    ON match_generation_jobs (id)
    WHERE status = 'completed'
      AND completion_email_attempted_at IS NULL;
