# 07 — Background Queue aur Concurrency

> **Scope:** `src/services/matchGenerationJobService.ts`, migrations `20261001_create_match_generation_jobs.sql` aur `20261009_add_match_generation_worker_token.sql`, aur relevant routes/startup in `src/server.ts`.

## 1. Queue ka lifecycle ek nazar mein

```text
POST request → profile validation → active job dhoondo / queued job banao
             → HTTP 202 + jobId → in-process worker job claim kare
             → running + heartbeat → matching batches → completed
                                      └ error → failed
GET status   → persisted status/error/timestamps padho
```

Statuses sirf `queued`, `running`, `completed`, `failed` hain. Database queue durable hai; worker polling in-process hai. API caller long match calculation ke liye wait nahin karta.

## 2. Job table aur indexes

`20261001_create_match_generation_jobs.sql` mein:

| Field | Role |
|---|---|
| `id UUID PRIMARY KEY` | Job identifier |
| `user_profile_id BIGINT REFERENCES user_profiles(id) ON DELETE CASCADE` | Owner profile |
| `status` | Default `queued`; allowed values par CHECK constraint |
| `error_message` | Public status response ke liye failure text |
| `created_at`, `updated_at` | Queue ordering aur stale-activity time |
| `started_at`, `completed_at` | Lifecycle timestamps |

Indexes:

```sql
CREATE UNIQUE INDEX match_generation_jobs_one_active_per_user
    ON match_generation_jobs (user_profile_id)
    WHERE status IN ('queued', 'running');

CREATE INDEX match_generation_jobs_queued_created_at
    ON match_generation_jobs (created_at)
    WHERE status = 'queued';

CREATE INDEX match_generation_jobs_running_updated_at
    ON match_generation_jobs (updated_at)
    WHERE status = 'running';
```

- **Partial unique index:** Ek profile ke liye ek waqt mein adhiktam ek queued/running job.
- **Queued index:** Oldest queued job order/poll claim lookup mein madad.
- **Running index:** Stale running jobs ke `updated_at` scan mein madad.
- Completed/failed rows unique active constraint mein nahin aate; naya request naya job bana sakta hai.

Migration `20261009_add_match_generation_worker_token.sql` `worker_token UUID` add karti hai. Claim ke waqt random token set hota hai. Yeh lease/fencing identity hai: purana worker nayi claim ke baad job status ko mutate na kar sake.

## 3. Create-or-get aur API responses

`POST /profiles/:userId/generate-matches`:

1. Auth required; user sirf apne profile ke liye request bhej sakta hai.
2. Invalid profile ID → `400`; doosre user ka ID → `403`.
3. Profile absent → `404`; required roles/locations/experience/skills missing → `422 PROFILE_INCOMPLETE`.
4. `createOrGetActiveMatchGenerationJob` existing queued/running job return kar sakta hai. Warna UUID ke saath `queued` insert.
5. Partial unique index race ko guard karta hai. `23505` unique violation par code dobara active job lookup karta hai; insert loop maximum **2 attempts**.
6. Response **202 Accepted** mein `jobId`, `status`, timestamps, error fields aate hain. `setImmediate` baad direct process ko kick karta hai; poller bhi queued job utha sakta hai.

`GET /profiles/:userId/generate-matches/:jobId` ownership aur UUID validate karta hai. Job ko `(jobId, userId)` pair se fetch karta hai; na mile to `404`. Response status/timestamps/error aur `missingFields` deta hai. Failed status ke waqt profile ab incomplete ho to response error ko profile completion guidance ke saath augment karta hai.

Ek failed/completed row active nahin hoti. Nayi request par naya job ban sakta hai. Koi separate retry endpoint/attempt counter nahin.

## 4. Claim CTE: atomic queue pickup

Background poller ka claim SQL:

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
    completed_at = NULL,
    error_message = NULL,
    updated_at = CURRENT_TIMESTAMP
FROM next_job
WHERE job.id = next_job.id
  AND job.status = 'queued'
RETURNING job.id, job.user_profile_id, job.worker_token
```

Line-by-line:

1. CTE sabse purana queued job chunne ki koshish karta hai.
2. `LIMIT 1` ek poll cycle mein ek job select karta hai.
3. `FOR UPDATE SKIP LOCKED`: doosra database worker jis row ko lock kar chuka ho, us par wait karne ke bajaye usko skip karega.
4. `UPDATE ... FROM next_job` select aur transition ko ek statement/atomic claim mein jodta hai.
5. Status `running`, random token, start/update timestamps set; purana completion/error clear.
6. `RETURNING` sirf successfully claimed job deta hai. Koi queued row na ho to `null`.

HTTP direct processing path ek aur guarded claim karta hai: `UPDATE ... WHERE id = $1 AND status = 'queued' RETURNING ...`. Worker/poller ne pehle claim kar liya ho to direct call false return karta hai; dono same job ko running mein dobara nahin claim karte.

## 5. Lease token, heartbeat aur matching writes

- Claim per-job UUID `worker_token` banata hai.
- Heartbeat har **60 seconds** scheduled hai; yeh `updated_at` renew karta hai sirf jab `id`, `status='running'`, aur `worker_token` teeno match karen.
- Heartbeat update mein zero rows mile to lease lost maana jata hai; matching ownership callback ko notify karta hai.
- Match generation ownership check har stage/batch ke aas-paas hota hai; batch save transaction ke andar bhi same `ensureOwnership` chalti hai.
- Success/failure status transition bhi `WHERE id = ... AND status='running' AND worker_token=...` se fenced hai. Purane token se status update zero rows karega.

Iska analogy: worker ko locker ki current key/token mila hai; purani key wala worker apne aap ko owner kehkar job complete nahin kar sakta. Heartbeat lease ko active rakhta hai; stale worker recovery baad mein job requeue kar sakti hai.

## 6. Stale recovery aur retry semantics

`recoverStaleMatchGenerationJobs()`:

```sql
UPDATE match_generation_jobs
SET status = 'queued',
    worker_token = NULL,
    started_at = NULL,
    error_message = NULL,
    updated_at = CURRENT_TIMESTAMP
WHERE status = 'running'
  AND updated_at < CURRENT_TIMESTAMP - INTERVAL '15 minutes'
```

- 15 minute se purana `updated_at` stale maana jata hai.
- Job requeue hota hai, old token clear hota hai; next claim fresh token lega.
- Recovery create-or-get se pehle aur background worker ke poll cycle mein chalti hai.
- Heartbeat interval 60 seconds, stale threshold 15 minutes.

**Retry count ka sach:** execution failures ke liye configured retry-count/attempt column nahin hai. Matching exception par job `failed` hota hai aur retry automatically nahin hoti. Stale recovery retry-like requeue hai (worker/process ruk gaya, heartbeat purana), not a counted failure retry. Create-or-get ka 2-iteration loop sirf unique-insert race recover karne ke liye hai; woh execution retry policy nahin.

Partial batch commits ke kaaran failed ya stale-requeued job ke baad match table mein pichhle committed batches reh sakte hain. Reprocessing upsert/no-op semantics use karta hai; detail `06_BATCH_PROCESSING_AND_PERFORMANCE.md`.

## 7. Concurrency: exact limit aur important caveat

**Background poller per server process:** `activeWorkerToken` non-null ho to next polling cycle naya job claim nahin karti. Isliye built-in background poller ek active claimed job run karta hai per process. Poll interval **2,000 ms**; agla cycle active run ke dauran bhi schedule hota hai, magar token gate claim rokti hai.

**Yeh global distributed concurrency limit nahin hai.**

- `activeWorkerToken` memory-local hai; har server process apna token rakhta hai.
- Multiple server replicas alag-alag jobs claim kar sakti hain. SQL locking same row ko double-claim se rokti hai, par all-processes total jobs ko `1` par cap nahin karti.
- `setImmediate` se chalne wala `processMatchGenerationJob(jobId)` direct claim route local `activeWorkerToken` gate use nahin karta. Uske tasks `activeProcessTasks` mein track hote hain; anek alag on-demand requests alag jobs concurrently chala sakti hain (har profile ka active-job unique index same profile ko rokta hai).

Isliye sahi interview jawab: **single background polling loop ka concurrency 1; whole deployment / direct-trigger path ke liye guaranteed global max nahin.** “Global concurrency limit = 1” kehna code se prove nahin hota.

## 8. Race scenarios samjhein

| Race | Protection / outcome |
|---|---|
| Same profile ke do requests ek saath | Partial unique active index ek insert ko rokta hai; `23505` handler active job dobara padhta hai. |
| Do pollers same queued row dekhen | `FOR UPDATE SKIP LOCKED` + atomic update; ek claim karta hai, doosra locked row skip karega. |
| HTTP direct trigger aur poller ek hi job claim karein | Dono status `queued` condition par update karte hain; pehla successful, doosra zero rows. |
| Old worker stale recovery ke baad continue kare | New claim ka token alag; heartbeat/completion/failure old token se update nahin karte. Ownership checks agle matching stages/batches ko abort karne mein madad karte hain. |
| Worker 15 min se zyada heartbeat update na kare | Poll/create recovery job requeue kar sakti hai. Agar worker sirf slow/stalled ho aur phir bhi kaam kar raha ho, old worker aur reclaimer overlap ka risk hota hai; token fencing stale worker ko job status own karne se rokti hai, aur batch ownership check guards writes. |
| Database heartbeat query error de | Error log/ownership error record hota hai; agla ownership check fail karke generation ko roke. Existing committed batches phir bhi rehte hain. |

## 9. Failure handling aur terminal status

`executeClaimedJob`:

- Success: heartbeat band; token match hone par `completed`, `completed_at`, updated timestamp set; token/error clear.
- Generation exception: heartbeat band; error log; token match ho to `failed`, generic user-safe message `"Match generation failed. Please try again."`, completion timestamp set, token clear.
- Status update query hi fail ho: alag error log; job `running` reh sakta hai aur baad mein 15-minute stale recovery use requeue kar sakti hai.
- Lease lost: completion/failure update token condition ki wajah se zero rows ho sakta hai; logs mein skipped status update bataya jata hai.

`error_message` mein underlying stack/message expose nahin hota; detailed failure server logs mein hoti hai.

## 10. Worker stop vs server signal integration

`startMatchGenerationJobWorker()` worker start karta hai aur idempotently stop callback deta hai. Stop:

1. `stopping = true` set karta hai.
2. Scheduled poll timer clear karta hai.
3. Current cycle, active worker job, aur tracked direct/process tasks drain hone ka wait karta hai (`Promise.allSettled` loop).
4. Worker singleton clear karke clean-stop log karta hai.

Lekin `server.ts` abhi:

```ts
startJobScheduler();
startMatchGenerationJobWorker();
...
app.listen(PORT, ...);
```

Stop callback ko store/use nahin karta, aur `SIGTERM`/`SIGINT` handlers se worker drain ya HTTP server close connect nahin kiya gaya. Isliye **worker-level graceful stop implemented hai, server-signal integration nahin**. Process abrupt band ho to job `running` chhoot sakta hai; stale recovery use baad mein queue karne ke liye hai, immediate shutdown coordination nahin.

## 11. Implementation status

| Status | Detail |
|---|---|
| **Implemented** | Durable job table; partial unique active-per-user rule; queued/running indexes; status polling; oldest-first claim CTE; row lock + `SKIP LOCKED`; worker token; 60s heartbeat; 15m stale recovery; status/error logging; tracked worker stop/drain. |
| **Implemented with limited scope** | Background poller single active token per process. |
| **Not implemented** | Global multi-process concurrency cap; failure retry count/backoff; signal handler calling worker stop; server HTTP/pool shutdown orchestration. |
| **Not guaranteed** | All batches atomic as one unit; stale jobs finish instantly; on-demand jobs constrained by the poller's one-token gate. |

## 12. Interview Q&A

**Q: `SKIP LOCKED` kis problem ko solve karta hai?**  
A: Multiple queue consumers same oldest job par block hone ke bajaye locked row skip karke available job claim kar sakte hain.

**Q: Worker token aur status check dono kyun?**  
A: Status queued/running lifecycle batata hai; token current lease owner ko fence karta hai, especially stale requeue ke baad old worker ke updates ko.

**Q: Failed job automatically kitni baar retry hota hai?**  
A: Failure par terminal `failed`; automatic counted retry nahin. Sirf stale running job 15-minute inactivity ke baad requeue hoti hai.

**Q: Kya ek deployment mein sirf ek job chalti hai?**  
A: Nahin keh sakte. Poller per process ek background job gate karta hai; replicas aur direct `setImmediate` trigger overall concurrency badha sakte hain.

**Q: Worker stop aur SIGTERM handler same cheez hain?**  
A: Nahin. Worker service stop callback active work drain karta hai, lekin server signal handler us callback ko abhi invoke nahin karta.

**Q: Client ko job result kaise milega?**  
A: POST `202` se `jobId`; phir authenticated GET status endpoint poll kare. Completed result alag matches endpoint se fetch hota hai.
