ALTER TABLE [public].[jobs]
ADD [skill_extraction_status] varchar(20)
NOT NULL
CONSTRAINT [DF_jobs_skill_extraction_status] DEFAULT 'UNKNOWN';
