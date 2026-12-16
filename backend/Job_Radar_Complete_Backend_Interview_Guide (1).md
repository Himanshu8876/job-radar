# Job Radar Backend — Complete Interview Study Guide
**Purpose:** A plain-English, interview-ready explanation of the backend: what it does, how data moves through it, why important design choices were made, what is implemented today, and what should be improved next.

> **Accuracy note:** This guide is based on the current backend source. Some older notes and test scripts may describe experiments rather than production guarantees. Where a feature is only partly wired into the running server, that limitation is called out so you do not accidentally overclaim it in an interview.

---

# 1. Project in One Minute

Job Radar is a job discovery and application-tracking platform. Its backend collects job postings from company ATS boards (Greenhouse, Lever, Ashby, and Workday), converts them to one common format, saves them in PostgreSQL, detects skills, and scores open jobs against a candidate profile. It also provides APIs for login, profiles, resume upload/extraction, applications, and matches. A daily scheduler runs collection, matching, and email notifications.

**Simplest explanation:** “The backend gathers jobs from company career sites, saves them in one format, compares them with a person's skills and preferences, and helps that person track applications.”

**Interview pitch:**

> “The backend is built with Node.js, TypeScript, Express, and PostgreSQL. It collects job posts from several ATS providers through separate adapters, normalizes them, and upserts them into a shared jobs table. It then detects job skills and scores open jobs against a candidate profile. Long match-generation work is stored in a PostgreSQL queue, processed in batches, and protected with worker ownership tokens and heartbeats so a restarted or stale worker cannot incorrectly take ownership of a newer attempt.”

Use “I implemented” only for the parts you personally worked on. If asked about an unfinished production concern, say so plainly and describe the next improvement.

# 2. Technology Stack

- **Node.js + TypeScript:** asynchronous backend runtime and static typing.
- **TypeScript strict mode:** catches many type mistakes during `npm run build`.
- **Express:** REST API routing and middleware.
- **PostgreSQL:** relational storage and queue coordination.
- **`pg` Pool:** connection pooling for database access.
- **JWT + bcrypt:** authentication and password hashing.
- **Greenhouse / Lever / Ashby / Workday:** job sources.
- **Cloudinary:** resume file storage.
- **Gemini:** resume information extraction.
- **Resend:** transactional and job-alert email.
- **node-cron:** scheduled collection and notification workflows.
- **Render:** backend deployment.
- **Neon:** hosted PostgreSQL.

# 3. Layered Architecture

A typical request moves through these layers:

1. **API/routes:** receives HTTP request, parses parameters and body.
2. **Middleware:** shared authentication; input checks and error responses are mostly handled inside individual routes.
3. **Services:** business rules such as collecting, saving, matching, parsing resumes.
4. **Data access:** parameterized SQL through a shared PostgreSQL pool.
5. **External adapters:** ATS providers, Cloudinary, Gemini, Resend.
6. **Scheduler/worker:** background collection, matching, and email tasks.

**Why separate layers?**
- Routes remain thin.
- Business logic can be tested without HTTP.
- External providers can change without rewriting persistence logic.
- The same services can be called by API routes and scheduled jobs.

# 4. Main Domain Tables

Exact columns should be checked in the current schema, but the core relationships are:

- `users`: login identity and password hash.
- `user_profiles`: candidate details, degree, experience, preferred roles/locations, resume URL.
- `user_profile_skills`: skills belonging to a profile.
- `companies`: company name, careers URL, ATS type, ATS identifier, active flag.
- `jobs`: normalized posting, company/source identifiers, description, location, experience, application URL, timestamps, closure state.
- `skills`: canonical skill dictionary and aliases.
- `job_skills`: links job postings to detected skills and their type.
- `applications`: jobs the user is tracking and application status.
- `job_matches`: per-profile job score and component scores/reason.
- `match_generation_jobs`: background match-generation queue records.

Relationships:
- One company can have many jobs.
- A profile can have many skills.
- A job can have many skills.
- A profile can have many matches.
- A profile can have applications for many jobs.
- A partial unique index enforces at most one active queue job per profile.

Foreign keys keep related records connected, and unique constraints prevent duplicate source jobs, duplicate job matches, and duplicate applications for the same profile/job pair.

# 5. Authentication and Authorization

Typical login flow:
1. User submits email and password.
2. Backend finds the user.
3. `bcrypt` compares the submitted password with the stored hash.
4. Backend issues a JWT containing user identity claims.
5. Frontend sends `Authorization: Bearer <token>`.
6. Auth middleware validates the token and attaches the user to the request.
7. Protected routes check that the user owns the profile/application they access.

The current login issues a JWT valid for **7 days**. Signup requires a password of at least **6 characters** and hashes it with bcrypt using 10 salt rounds. Signup creates a `users` row; profile creation is a separate API operation. The current profile design uses the user ID as the profile ID.

**Important accuracy point:** Authentication is not applied uniformly to every route. The guide's API section below calls out routes that are currently public; do not claim that every backend endpoint is protected.

The database dump contains a `signup_otps` table, but the current signup route does not use it; it registers the user directly.

**Security principles**
- Never store plaintext passwords.
- Never commit secrets or `.env`.
- Use parameterized SQL to prevent SQL injection.
- Enforce ownership checks in backend, not only in frontend.
- Keep JWT and API secrets in Render environment variables in production.
- Do not expose raw database errors or secrets in HTTP responses.

These are good practices, not a claim that every one is fully enforced in this codebase. For example, CORS currently uses its default open configuration, there is no shared request-schema validator or rate limiter, and some routes return caught error text to the caller. A production hardening pass should address those gaps.

# 6. ATS Collection Pipeline

## 6.1 Why adapters?

Each ATS returns different JSON. A collector adapter hides those differences behind one common contract. The system can add another ATS without changing the entire pipeline.

Conceptual contract:

```ts
interface JobCollector {
  collectJobs(): Promise<{
    jobs: NormalizedJob[];
    isComplete: boolean;
  }>;
}
```

`isComplete` matters: an incomplete response must not be treated as proof that missing jobs have closed.

## 6.2 Normalized job

```ts
interface NormalizedJob {
  source: string;
  sourceJobId: string;
  title: string;
  description: string;
  location?: string;
  country?: string;
  employmentType?: string;
  experienceMin?: number;
  experienceMax?: number;
  postedAt?: Date;
  updatedAt?: Date;
  applicationUrl: string;
  workplaceType?: string;
}
```

## 6.3 Collector factory

The factory selects the right adapter using a company's configured `ats_type`, such as:
- `greenhouse`
- `lever`
- `ashby`

Supported adapters in the current factory are Greenhouse, Lever, Ashby, and Workday. Unknown ATS types are reported as unsupported/skipped, not mistaken for a global network outage.

## 6.4 Collection flow

1. Load active companies from PostgreSQL.
2. Select an adapter for each company's ATS metadata.
3. Fetch that company's public job board.
4. Transform provider data into `NormalizedJob`.
5. Save jobs and their skill relationships.
6. Track which jobs were seen in the current complete run.
7. Mark missing jobs closed only when the collection was complete and safe to do so.
8. Record success/failure counts and duration.

The collector service processes up to **10 companies at a time**. Bounded concurrency reduces API pressure and memory spikes without starting a request for every company at once.

## 6.5 Upsert and deduplication

The stable identity is `(source, source_job_id)`, not title. A job title can change or appear at multiple companies; the ATS source ID is a better identity.

The bulk path first removes duplicates within a fetched snapshot, extracts skills, checks which source IDs already exist, then writes jobs in chunks of **100** inside PostgreSQL transactions. The database unique key on `(source, source_job_id)` is the final deduplication guard. Upsert means:
- If the posting already exists, update its fields and last-seen timestamp.
- If it is new, insert it.
- Update job-skill links as required.
- Avoid creating duplicate rows on repeated daily runs.

## 6.6 Closing missing jobs safely

A job absent from a company response may be closed, but only if the response/run is complete. If the ATS timed out or the network failed, closing all unseen jobs would incorrectly mark live postings as closed.

Good failure classification:
- **Company-specific 404/invalid board identifier:** likely configuration issue.
- **Timeout or temporary DNS/network error:** transient fetch failure.
- **Incomplete pagination/partial response:** do not close missing jobs.
- **Complete successful board response:** safe to compare last-seen jobs and close genuinely missing postings.

# 7. Skill Extraction

The skill pipeline cleans descriptions and maps text to canonical skills.

Typical steps:
1. Decode HTML entities.
2. Remove HTML tags while preserving useful text.
3. Normalize case and whitespace.
4. Search the canonical skills dictionary and its aliases with whole-word/phrase matching (including small plural forms), not just an unrestricted substring search.
5. Look at sections such as qualifications, requirements, and preferred qualifications to classify detected skills as `REQUIRED` or `NICE_TO_HAVE`.
6. Preserve detected OR-style requirement groups as metadata where the extractor finds them.
7. Save the relationships in `job_skills`.

Examples of aliases depend on the rows in the skills table. The resume parser separately asks Gemini to normalize common variants such as ReactJS and Postgres; do not confuse that AI prompt with the deterministic job-description skill dictionary.

**Limitation:** this is dictionary/keyword matching, not deep semantic understanding. It can miss unusual phrasing, misread context, and classify ambiguous requirements imperfectly. The score calculation counts matched skill rows by skill type; it does not reason like a human recruiter about every requirement group.

# 8. Matching Engine

Matching compares a profile with open, eligible jobs and persists a score and explanation.

## 8.1 Components

The documented scoring design uses six components:

- **Skill score (35% overall):** required skills have 80% of the skill component and nice-to-have skills 20%.
- **Role score (20%):** preferred role aliases and related role groups.
- **Experience score (20%):** experience requirements vs candidate experience.
- **Seniority score (15%):** intern/fresher/junior roles favored for early-career profiles.
- **Location score (5%):** preferred cities, India-based jobs, remote/hybrid.
- **Education score (5%):** degree requirements vs candidate education.

Overall formula:

```text
overallScore =
    skillScore      * 0.35
  + roleScore       * 0.20
  + experienceScore * 0.20
  + seniorityScore  * 0.15
  + locationScore   * 0.05
  + educationScore  * 0.05
```

All components are on a 0–100 scale. Check current source before asserting edge-case behavior.

## 8.2 Examples of component behavior

- A job with no explicit experience requirement can receive a full experience score under the documented rules.
- A user meeting the minimum experience requirement receives full experience credit.
- Below-minimum experience can receive proportional credit rather than always being rejected.
- Preferred city matches improve location fit.
- Remote jobs are evaluated with the product's India-first location rules.
- Senior/lead roles are penalized for junior profiles.
- Match reasons translate component scores into readable explanations.

## 8.3 Why batch matching was needed

The initial approach loaded a very large number of jobs and related skill data into memory, computed every match, and accumulated a large result array before writing. With tens of thousands of jobs, this increased heap pressure and caused a Node.js out-of-memory crash.

The optimized design:
1. Captures a fixed maximum job ID for the run.
2. Reads eligible jobs in stable keyset pages of 250.
3. Loads skills for the current page only.
4. Calculates scores for that page.
5. Writes that page in a database transaction, skipping no-op updates when the saved scores/reason have not changed.
6. Releases page data and continues from the last job ID.
7. Logs page counts, timing, and process memory.

**Why keyset pagination?**
- It uses a stable cursor such as `jobs.id > afterJobId`.
- It avoids the growing cost and instability of large `OFFSET` pagination.
- A fixed maximum ID prevents newly inserted jobs from extending the same run indefinitely.
- Stable ordering avoids duplicate/skipped rows when implemented consistently.

The batch size is a tunable parameter: smaller batches lower peak memory but add database round trips; larger batches may improve throughput but increase memory and transaction size.

# 9. Background Queue — `match_generation_jobs`

The queue turns a long-running request into a durable background task. Instead of making the HTTP request wait for all matching work, the API creates or retrieves a queue record and returns quickly.

Conceptual schema:

```sql
CREATE TABLE match_generation_jobs (
  id UUID PRIMARY KEY,
  user_profile_id BIGINT NOT NULL
    REFERENCES user_profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  worker_token UUID
);
```

Useful indexes:

```sql
CREATE UNIQUE INDEX match_generation_jobs_one_active_per_user
ON match_generation_jobs(user_profile_id)
WHERE status IN ('queued', 'running');

CREATE INDEX match_generation_jobs_queued_created_at
ON match_generation_jobs(created_at)
WHERE status = 'queued';

CREATE INDEX match_generation_jobs_running_updated_at
ON match_generation_jobs(updated_at)
WHERE status = 'running';
```

The `worker_token` column was added through a migration. Existing production databases must have that migration applied before code that expects the column is deployed.

## 9.1 Queue statuses

- `queued`: accepted and waiting.
- `running`: claimed by a worker and being processed.
- `completed`: processing finished successfully.
- `failed`: processing ended with an error.

`error_message` stores a safe message for the client; the detailed exception is logged on the server. Timestamps make the lifecycle observable.

## 9.2 Create-or-get active job

When the user requests match generation:
1. Check for an existing queued/running job for that profile.
2. If one exists, return it instead of enqueuing a duplicate.
3. Otherwise insert a new `queued` record.
4. A partial unique index on the profile and active statuses protects against concurrent duplicate requests.
5. The frontend receives the queue job ID/status and polls a status endpoint.

This is idempotent at the user-request level: repeated clicks should not create multiple active matching jobs for the same profile.

# 10. Atomic Claiming and Concurrency

Two workers must not claim the same queued row. PostgreSQL coordinates claims with row locks.

Conceptual claim pattern:

```sql
WITH next_job AS (
  SELECT id
  FROM match_generation_jobs
  WHERE status = 'queued'
  ORDER BY created_at
  LIMIT 1
  FOR UPDATE SKIP LOCKED
)
UPDATE match_generation_jobs AS job
SET status = 'running',
    worker_token = $1,
    started_at = CURRENT_TIMESTAMP,
    updated_at = CURRENT_TIMESTAMP
FROM next_job
WHERE job.id = next_job.id
  AND job.status = 'queued'
RETURNING job.id, job.user_profile_id, job.worker_token;
```

The background worker uses this single SQL statement: a CTE selects a queued row with `FOR UPDATE SKIP LOCKED`, then that statement updates the row to `running`, sets timestamps, and assigns a fresh random `worker_token`. The API's direct processing attempt uses a conditional `UPDATE ... WHERE status = 'queued'` as its claim guard. Both approaches make a row transition from queued to running only once.

`FOR UPDATE` locks the selected row until the transaction finishes. `SKIP LOCKED` lets another worker skip a row already locked by a different worker instead of waiting for it. The claim/update must be atomic; do not select a job in one transaction and claim it later without rechecking state.

**Why a worker token?**
A status alone is insufficient to establish ownership. Imagine worker A becomes slow, its job is declared stale, and worker B reclaims it. Worker A might later wake up and overwrite worker B's status or results. Each claim therefore gets a new UUID token. The worker must prove it still owns the job before heartbeats, writes, completion, or failure updates.

# 11. Heartbeat and Stale-Job Recovery

## 11.1 What is a heartbeat?

A heartbeat updates `updated_at` periodically while a job is actively running. The current heartbeat interval is **60 seconds**.

Conceptual update:

```sql
UPDATE match_generation_jobs
SET updated_at = NOW()
WHERE id = $1
  AND status = 'running'
  AND worker_token = $2;
```

The `worker_token` predicate is crucial: a stale worker cannot refresh a job that has already been reassigned to a newer worker.

## 11.2 Why heartbeat is needed

Without a heartbeat, a long matching run may appear abandoned simply because its initial `updated_at` is old. With a heartbeat, the system can distinguish:
- a long but active job that keeps updating its heartbeat;
- a crashed/disconnected worker that stops updating it.

## 11.3 Stale-job recovery

The recovery process looks for jobs that remain `running` but have not updated their heartbeat for **15 minutes**.

Conceptually:

```sql
UPDATE match_generation_jobs
SET status = 'queued',
    worker_token = NULL,
    started_at = NULL,
    error_message = NULL,
    updated_at = NOW()
WHERE status = 'running'
  AND updated_at < NOW() - INTERVAL '15 minutes';
```

This is illustrative; production recovery must coordinate with ownership tokens and actual transaction/claim logic. Do not copy this simplified statement blindly if the live implementation uses additional checks.

A recovered job can be retried by the worker. Recovery should be observable in logs, and retry count/backoff/dead-letter policy can be added if repeated failures become common.

There is no retry counter or exponential backoff in the current queue schema. A stale job is requeued; a normal processing error is marked `failed` with a user-safe message. A user can request another job after that failure. Repeated failures therefore need operational monitoring rather than relying on an automatic retry limit.

## 11.4 The stale-worker race

Scenario:
1. Worker A claims job with token A.
2. Worker A stops making progress.
3. Recovery requeues the job.
4. Worker B claims it with token B.
5. Worker A unexpectedly resumes.

Without fencing, worker A could write stale results or mark the job completed. With token fencing, updates require the current token, so token A no longer matches.

The implementation also checks ownership in the write transaction and holds the job-row lock while writing a batch. This reduces the race between checking ownership and committing results.

**Interview sentence:** “The heartbeat detects liveness; the worker token enforces ownership. They solve different problems.”

# 12. Worker Lifecycle and Polling

A worker loop repeatedly:
1. Checks whether shutdown has been requested.
2. Runs stale-job recovery.
3. Claims the next queued job atomically.
4. Processes it.
5. Updates completion/failure only if the worker still owns the job.
6. Schedules another cycle after **2 seconds**.

`server.ts` starts this worker and the daily scheduler when the API process starts.

The background worker tracks one job at a time in its own polling loop. It starts the job without waiting for the entire match run to finish, then schedules another cycle; later cycles can continue stale-job recovery while the job runs. The active-worker marker prevents that polling loop from claiming a second job. The match-generation API also schedules an immediate `processMatchGenerationJob` attempt after returning the response. Both paths use a conditional database claim (`status = 'queued'`), so only one can change a given queue row to `running`.

The immediate API path is not limited by the polling loop's one-job marker. Different profiles can therefore start multiple match runs at the same time if several requests arrive; the database prevents two attempts from claiming the *same* queue row, but it does not impose a global concurrency cap.

## 12.1 Completion and failure

On success:
- verify the worker token still matches;
- set status to `completed`;
- set `completed_at` and `updated_at`;
- clear `worker_token`.

On failure:
- verify ownership before setting `failed`;
- store a safe user-facing message while logging detailed errors on the server;
- set `completed_at` and `updated_at`;
- clear `worker_token`.

Never let a worker update a queue row merely by ID if ownership can have changed.

## 12.2 Graceful shutdown

The worker exposes a stop function that can be awaited by its caller.

A graceful stop should:
1. Stop future polling/timer ticks.
2. Prevent new jobs from being claimed.
3. Wait for an in-progress claim cycle to finish.
4. Wait for in-flight matching tasks to finish or follow a defined cancellation policy.
5. Resolve the stop promise.
6. Only then close the PostgreSQL pool.

Why? If `pool.end()` runs while the worker still has database queries, the process can emit errors like “Cannot use a pool after calling end on the pool.”

The local test uses this ordering:

```ts
const stopWorker = startMatchGenerationJobWorker();

try {
  // Wait for the test job to complete.
} finally {
  await stopWorker();
  await pool.end();
}
```

The core rule is: **stop and await background work before closing shared resources**. The worker has a graceful stop API, but the current `server.ts` does not register `SIGTERM`/`SIGINT` handlers to call it. Do not claim that production process shutdown is fully wired until that hook is added and tested.

## 12.3 Worker state in memory vs durable queue in PostgreSQL

The queue records are durable in PostgreSQL, but timers, active promises, and stop state live in process memory. If Render restarts the process, in-memory promises disappear; the queue records remain. On startup, stale recovery can requeue abandoned running jobs.

For multiple backend instances, database locking and worker-token fencing are essential. Each instance can poll the same queue without intentionally processing the same claim. Heartbeat thresholds must account for expected processing time, deployment interruptions, and database latency.

# 13. API Request Flow for Match Generation

A typical asynchronous API flow is:

1. Frontend calls `POST /profiles/:userId/generate-matches`.
2. Backend validates authentication and profile ownership.
3. Backend checks that the profile has preferred roles, locations, skills, and experience.
4. Backend creates or reuses the active queue job.
5. Backend returns `202 Accepted` with a queue ID/status because work is accepted, not necessarily finished.
6. The route schedules an immediate processing attempt; the polling worker can also claim queued work.
7. Frontend polls `GET /profiles/:userId/generate-matches/:jobId`.
8. Frontend stops polling when status becomes `completed` or `failed`.
9. Frontend fetches the stored matches and renders cards.

`202 Accepted` is not the same as “matching finished.” It means the request was accepted for processing. Polling responses such as `200 OK` mean the status request succeeded; inspect the response body to determine whether the job is queued, running, completed, or failed.

The matching service writes scores for open jobs, but the match-reading query further filters what users see: it requires a positive role score, seniority score of at least 80, positive location score, no unmet minimum-experience requirement, and no existing application for that job.

# 14. API Map and Request Behavior

| API area | Main routes | Current behavior |
| --- | --- | --- |
| Authentication | `POST /auth/signup`, `POST /auth/login`, `GET /auth/me` | Signup/login are public; `/me` requires a valid JWT. |
| Profiles | `GET/POST /profiles`, `GET/PUT /profiles/:id` | A single-profile read/write checks ownership. `GET /profiles` currently returns all profiles without authentication. |
| Skills | `GET /skills`, `POST/DELETE /profiles/:id/skills...` | Skill catalog is public; profile skill changes require JWT and owner match. |
| Jobs | `GET /jobs`, `GET /jobs/:id`, `GET /jobs/matches/:userId` | Job list and matches require JWT; job detail is public. `POST /jobs` is an unauthenticated manual/testing route. |
| Applications | `GET/POST /applications`, `PUT/DELETE /applications/:id` | Requires JWT and limits reads/writes to the authenticated profile. |
| Resumes | `POST /resumes/resume`, `GET /resumes/extract` | Requires JWT. Upload accepts PDF MIME type up to 5 MB, stores it in Cloudinary, and saves the URL. Extraction returns Gemini's parsed data; it does not automatically update profile fields. |
| Match generation | `POST/GET /profiles/:userId/generate-matches...`, `GET /profiles/:userId/matches` | Requires JWT and checks the requested profile belongs to the caller. |
| Operations | `POST /collect`, `/collect/:companyId`, `/daily-run`, `GET /db-test` | These routes currently have no authentication. `/collect` and `/daily-run` can run long workflows synchronously. |

This table describes the code, not an ideal public deployment. Before exposing this service broadly, protect administrative/collection endpoints, restrict the all-profiles route, add request validation and rate limiting, and define a controlled CORS policy. Do not claim those protections are already present.

## Resume upload and extraction

1. The authenticated user uploads a PDF in the `resume` form field.
2. Multer keeps the file in memory and rejects files over 5 MB or with a non-PDF MIME type.
3. The backend streams the file to Cloudinary and stores the returned secure URL in that user's profile.
4. The extraction endpoint asks Gemini to return structured JSON for personal details, education, work history, skills, and preferred roles.
5. Gemini is retried up to three times for HTTP 503 responses with increasing delays. An empty or invalid JSON response becomes an error.

The extraction endpoint returns the parsed information to the client; it does not automatically write those extracted fields into the profile. The client or a later API call must save any approved values.

## Application tracking

Applications belong to one profile and one job. Current statuses are `NEW`, `SAVED`, `APPLIED`, `INTERVIEW`, `REJECTED`, and `OFFER`. Creating or updating an application to `APPLIED` sets `applied_at`; duplicate profile/job applications are rejected by a database uniqueness constraint. Updates and deletes include the authenticated profile ID, so a user cannot change another user's application by guessing its ID.

# 15. Email and Scheduler Flow

The daily workflow is conceptually:
1. Run collectors for active companies.
2. Save/update jobs and job-skill links.
3. Generate matches for eligible profiles.
4. Identify new matching jobs that have not already been emailed.
5. Send the digest through Resend.
6. Mark notifications as sent to avoid repeated alerts.

A cron expression `0 9 * * *` runs at 9:00 AM in the configured `Asia/Kolkata` timezone. Each API server process starts the scheduler; there is no database lock preventing multiple server instances from running the same scheduled pipeline at the same time. If the service is scaled horizontally, move scheduling to a single dedicated process or add distributed coordination.

The daily runner collects companies, then processes users sequentially: generate matches, read qualifying matches that have not been emailed, send a digest, and only mark them emailed after send succeeds. If email sending fails, those matches remain eligible for a later email attempt. The manual `/daily-run` route runs this same long workflow synchronously.

# 16. PostgreSQL and Database Connection Pool

A shared `pg.Pool` reuses database connections rather than opening a new connection for every query.

Typical benefits:
- lower connection setup overhead;
- bounded connection count;
- shared access for routes, services, and workers.

The current pool disables SSL for URLs containing `localhost` or `127.0.0.1` and enables SSL for remote URLs. The remote option currently uses `rejectUnauthorized: false`: traffic is encrypted, but the client does not validate the server certificate. For stronger production TLS verification, configure the provider's trusted CA/certificate settings instead of leaving certificate validation disabled. The pool uses the shared `DATABASE_URL`; local and hosted environments must each provide the correct value.

`DATABASE_URL` is environment-specific:
- local `.env` controls local scripts when loaded by the process;
- Render's Environment settings control the deployed service;
- changing one does not automatically change the other.

Never print the full connection string in logs or share it publicly.

# 17. Performance and Scale

## Problems encountered
- Loading all jobs and all skill data into memory created high heap usage.
- A large match array increased memory pressure.
- A long-running job could block a worker loop if awaited in the wrong place.
- A stale worker could overwrite a newly claimed job without ownership fencing.
- A stopped test worker could continue using a pool after `pool.end()`.

## Implemented in the current code
- Keyset pagination in batches of 250, with a fixed maximum job ID for each run.
- Aggregate skill counts for only the current batch.
- Upsert match results batch-by-batch and skip no-op updates when scores/reasons have not changed.
- Keep each batch write in a transaction and check queue ownership before writing.
- Log batch timing, processed counts, and process memory.
- Use heartbeats, stale-job recovery, and a fresh worker token per claim.
- Bound company collection to 10 companies at a time.
- Provide an awaitable worker stop function.

## Recommended next improvements
- Connect the stop function to server `SIGTERM`/`SIGINT` handling and close the HTTP server/database pool in order.
- Add a global limit for match runs started by API requests; the current direct `setImmediate` path can process different profiles concurrently.
- Add retry counts, backoff, and a maximum-attempt/dead-letter policy.
- Ensure only one scheduler runs when deploying multiple API instances.
- Add automated integration tests for concurrent claims, recovery, and retries.
- Add request validation, rate limiting, tighter CORS, and authentication for operational endpoints.
- Validate the remote PostgreSQL certificate rather than disabling certificate validation.

## Trade-offs
- Smaller batches: less peak memory, more round trips.
- Larger batches: potentially faster, higher memory and transaction costs.
- More worker instances: more throughput, but requires robust DB coordination and provider rate limits.
- Aggressive stale threshold: faster recovery but risk duplicate attempts during slow operations.
- Conservative stale threshold: fewer false recoveries but slower restart after a genuine crash.

# 18. Monitoring and Debugging Checklist

For a production matching issue, check in this order:

1. Is the Render deployment healthy?
2. Does the database connectivity endpoint execute a real query?
3. Is Render using the intended Neon `DATABASE_URL`?
4. Does the queue table exist, including the `worker_token` migration?
5. Was a queue row created?
6. Is status `queued`, `running`, `completed`, or `failed`?
7. If `running`, is `updated_at` moving?
8. Are worker logs showing claim, batch progress, and completion?
9. If failed, what does `error_message` say?
10. Are `job_matches` rows being written for the expected profile?
11. Does the frontend poll the correct queue ID and stop on terminal status?
12. Is the database near a storage, compute, or network-transfer limit?

Do not infer that matching completed merely because the server is live. Likewise, no search results in Render logs can mean the searched phrase was not emitted or is outside the selected time window; it does not prove that the worker failed.

# 19. Local Testing Lessons

The backend package does not define a standard `npm test` command. It contains manual TypeScript test scripts for score behavior, matching batches, and the queue worker, plus SQL fixtures. For example, the scale script inserts up to 1,000 synthetic jobs and calls `generateMatchesForUser`; the worker script creates/reuses a queue job, polls its status, then stops the worker before calling `pool.end()`.

Treat these as local experiments, not as a repeatable CI suite or proof of production performance. Run data-writing scripts only against a disposable test database: they use the configured `DATABASE_URL`. Production behavior also depends on database latency, job data, provider availability, and deployment settings.

# 20. Interview Questions and Model Answers

## Q1. Why use a background queue?
“Matching thousands of jobs can take longer than an HTTP request should remain open. The API creates or reuses a durable queue record and returns `202 Accepted`; a worker performs the work, and the frontend polls status.”

## Q2. Why PostgreSQL as the queue?
“The application already uses PostgreSQL, so a database-backed queue avoids introducing another service. Row locks and `SKIP LOCKED` support atomic claiming. A dedicated queue such as Redis/BullMQ could be a future option if throughput and scheduling needs outgrow the current approach.”

## Q3. What is `FOR UPDATE SKIP LOCKED`?
“`FOR UPDATE` locks selected rows within a transaction. `SKIP LOCKED` lets concurrent workers skip rows already locked by another worker, helping them claim different jobs without waiting on the same row.”

## Q4. What does the heartbeat do?
“It periodically updates the job's `updated_at` timestamp while processing is alive. If that timestamp becomes too old, the job may be stale and eligible for recovery.”

## Q5. Why is a heartbeat not enough?
“A heartbeat tells us about liveness, but does not by itself prevent an old worker from writing after reassignment. A unique worker token acts as a fencing token: only the current token owner can heartbeat, write, or finalize the job.”

## Q6. What is stale-job recovery?
“It detects jobs stuck in `running` without a recent heartbeat and makes them eligible for retry. Recovery must be coordinated with ownership checks so an old worker cannot corrupt the new attempt.”

## Q7. Why batch matching?
“To control peak memory. Rather than loading every job and every match into memory, I page jobs by ID, load related skills for one batch, score and persist that batch, then move on.”

## Q8. Why keyset pagination instead of OFFSET?
“Keyset pagination uses a stable cursor and avoids scanning/skipping a growing offset. With a fixed upper job ID and stable ordering, it also prevents newly inserted jobs from extending the current run indefinitely.”

## Q9. What does `202 Accepted` mean?
“The server accepted the background task. It does not mean the task is finished. The client checks the queue status until it reaches a terminal state.”

## Q10. How do you prevent duplicate active jobs?
“An application-level create-or-get check improves user experience, while a partial unique index on profile ID for `queued`/`running` states enforces the invariant under concurrent requests.”

## Q11. How do you handle a Render restart?
“The queue state is stored in PostgreSQL, not only in memory. On restart, the worker can recover abandoned running jobs after their heartbeat becomes stale. In-flight in-memory work is lost, so operations must be retry-safe.”

## Q12. How do you prevent duplicate job postings?
“Use a stable source identifier, typically `(source, source_job_id)`, and an upsert rather than relying on titles. This lets daily runs update existing postings instead of duplicating them.”

## Q13. How do you avoid marking live jobs closed after a network error?
“Only compare missing jobs against a complete successful board result. A timeout, 404, or partial response should not automatically close every unseen posting.”

## Q14. What scaling problem did batching address?
“The original full-load approach used too much memory as the job set grew. We changed matching to page through jobs, load skill aggregates for one page, and save that page before moving on. This reduces peak memory use; it does not by itself prove a production capacity limit.”

## Q15. How do you test the queue?
“Create a test queue job, start the worker, poll its status, verify completion and saved matches, then stop and await the worker before closing the database pool. Also test failure paths and stale recovery.”

## Q16. What would you improve next?
“Add retry count and exponential backoff, a dead-letter policy for repeatedly failing jobs, richer metrics and alerts, idempotency tests, integration tests for concurrent claims, and potentially a dedicated queue technology if volume justifies it.”

## Q17. Is production shutdown fully graceful?
“The worker exposes an awaitable stop function, and the local worker test calls it before ending the database pool. The API server does not yet wire that function to operating-system shutdown signals, so I would add and test that integration before claiming full production graceful shutdown.”

# 21. Important Terminology

- **Queue:** durable list of work waiting to be processed.
- **Worker:** process that claims and executes queued work.
- **Heartbeat:** periodic signal that a task is still alive.
- **Stale job:** a running job with no heartbeat within the configured threshold.
- **Fencing token / worker token:** unique per claim; prevents an old owner from writing after reassignment.
- **Atomic claim:** selecting and changing job state as one coordinated database operation.
- **Idempotency:** repeating an operation does not create duplicate effects.
- **Upsert:** insert a row or update the existing row on conflict.
- **Keyset pagination:** fetch the next page using a cursor rather than a growing offset.
- **Graceful shutdown:** stop accepting new work, wait for in-flight work, then close resources.
- **Backpressure:** limit incoming work/concurrency so dependencies are not overwhelmed.
- **Dead-letter queue:** storage for jobs that repeatedly fail and should stop automatic retries.
- **Observability:** logs, metrics, timestamps, and error states that explain system behavior.

# 22. A Strong 2-Minute End-to-End Explanation

“Job Radar is built as a layered Express and TypeScript backend. The company table stores ATS metadata, and a factory chooses a Greenhouse, Lever, Ashby, or Workday adapter. Each adapter fetches postings and normalizes them into a shared job contract. We upsert by source and source job ID, extract skills, and only close jobs when a collection is complete.

The matching engine compares a candidate profile with open jobs using weighted skill, role, experience, seniority, location, and education scores. The first large-scale version held too much data in memory, so I moved processing to stable keyset batches: load a batch, load its skill data, score it, persist it, and continue.

Because matching is long-running, the API creates or reuses a PostgreSQL queue job and returns `202 Accepted`. A worker claims jobs atomically using row locks and `SKIP LOCKED`. It assigns a worker token, updates a heartbeat while running, and uses stale-job recovery to requeue abandoned work. The token fences off an old worker if the job has been reassigned. The worker exposes a stop function, but the API process still needs signal-handler wiring for full graceful shutdown. Batching reduces peak memory, while the queue provides observable background processing and a recovery path.”

# 23. Last-Minute Interview Revision

Memorize these six statements:
1. **ATS adapters normalize different provider APIs into one job contract.**
2. **`(source, source_job_id)` is the stable job identity for upsert/deduplication.**
3. **Weighted scoring ranks jobs against profile skills, role, experience, seniority, location, and education.**
4. **Keyset batching controls memory and avoids large offsets.**
5. **Heartbeat detects liveness; worker token enforces ownership; stale recovery enables retry.**
6. **The worker has an awaitable stop function; production signal-handler wiring is still a follow-up.**

When you are unsure of an exact implementation detail, say: “The design is …; I would confirm the exact threshold or query in the current source.” This is better than inventing a value or claiming a feature that is not present.
