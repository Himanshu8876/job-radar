# 06 — Batch Processing aur Performance

> **Scope:** `src/services/matchingService.ts` ke match-generation batch path par focus. Queue aur worker lifecycle `07_BACKGROUND_QUEUE_AND_CONCURRENCY.md` mein alag se explain ki gayi hai.

## 1. Batch kyun?

Har profile ke liye hazaaron jobs ko ek saath memory mein load karke write karna heavy hoga. Is implementation mein matching **250 jobs per batch** chalti hai. Har batch mein jobs fetch → skill counts aggregate → scores calculate → bulk upsert. Socho conveyor belt: ek baar mein 250 items, phir next 250.

## 2. Keyset batching: offset nahin, last ID

Run pehle currently open jobs ka `MAX(id)` capture karta hai. Phir page-number/`OFFSET` ke bajaye har batch last processed ID ke baad se padhta hai:

```sql
WHERE closed_at IS NULL
  AND ($1::bigint IS NULL OR id > $1::bigint)
  AND id <= $2::bigint
ORDER BY id
LIMIT $3::integer
```

Parameters: `$1 = afterJobId`, `$2 = captured maxJobId`, `$3 = 250`.

- Pehle batch mein `afterJobId = NULL`, isliye `id > afterJobId` guard bypass.
- Agle batch mein cursor pichhle batch ka aakhri `job.id`.
- `id <= maxJobId` generation start ke baad aaye naye, bade IDs ko isi run se bahar rakhta hai.
- `ORDER BY id` stable cursor deta hai; bade offsets scan karne ki zaroorat nahin.
- `closed_at IS NULL` har batch ke selection waqt active jobs rakhta hai.

### What-if

- **Run ke beech naya job insert ho?** Uski ID captured max se badi ho to agli generation run tak chhootega.
- **Batch mein 250 se kam jobs?** Agle query mein empty result milta hai; loop rukta hai.
- **Job close ho chuka ho?** Selection query usko skip karti hai. Run ke dauran state badalne par selection aur later aggregate query ke beech snapshot ek hi transaction mein nahin hai—yeh per-run global snapshot guarantee nahin.

## 3. Har batch ke andar kya hota hai

### A. Jobs, phir batched skill counts

Selected IDs ke liye ek aggregate query `job_skills` aur `user_profile_skills` ko join karke `(job_id, skill_type)` ke mutabiq `COUNT(*)` aur `COUNT(ups.skill_id)` nikalti hai. JavaScript map counts ko required/nice buckets mein rakhta hai. Yaani per-job skill-query loop nahin; batch ka aggregate query hota hai.

```sql
GROUP BY js.job_id, js.skill_type
```

Grouping simple counts hai—requirement-group OR handling nahin. Skill rows na hon to map fallback dono totals zero deta hai aur skill score zero calculate hota hai. Role/experience/seniority/location/education scores batch ke har job ke liye existing helper functions se calculate hote hain.

### B. Ek transaction mein batch upsert

Ek batch ki saari `MatchToSave` rows ek `INSERT ... VALUES (...), (...)` query mein jati hain. Har row ke 10 bound values hain; 250 rows par query mein 2,500 parameters ho sakte hain.

```sql
ON CONFLICT (job_id, user_profile_id)
DO UPDATE SET ...
WHERE (
  job_matches.score, job_matches.skill_score,
  job_matches.role_score, job_matches.experience_score,
  job_matches.location_score, job_matches.education_score,
  job_matches.seniority_score, job_matches.reason
) IS DISTINCT FROM (
  EXCLUDED.score, EXCLUDED.skill_score,
  EXCLUDED.role_score, EXCLUDED.experience_score,
  EXCLUDED.location_score, EXCLUDED.education_score,
  EXCLUDED.seniority_score, EXCLUDED.reason
)
```

Line-by-line:

1. `(job_id, user_profile_id)` unique conflict par duplicate match row banane ke bajaye existing row update hoti hai.
2. `EXCLUDED.*` proposed insert ke naye component scores/reason ko refer karta hai.
3. Tuple `IS DISTINCT FROM` purane aur naye values ko null-safe compare karta hai.
4. Values identical hon to update skip—**no-op write nahin hoti**. Isse needless row writes/WAL aur update churn kam hota hai.
5. Compare list mein score components aur reason hain; `email_sent_at` is upsert mein update nahin hota.

Transaction shape:

```text
connect → BEGIN → (ownership check) → bulk INSERT/UPSERT → COMMIT
                                      error → ROLLBACK
                         finally → release client
```

`ensureOwnership` queue job hone par transaction ke andar bhi call hota hai. Is batch ka write atomic hai: insert/upsert fail ho to us batch ke writes rollback hote hain. Pichhle successfully committed batches rollback nahin hote.

## 4. Transaction boundary aur retry behavior

**Ek profile ka poora match run single transaction nahin hai.** Har 250-job batch apni transaction rakhta hai. Isse locks aur transaction duration bounded hote hain, lekin mid-run error ke baad pehle ke batch writes persist rehte hain. Agli run dobara scan karke upsert karti hai; unchanged rows no-op guard se skip hongi.

Queued worker failure par status `failed` hota hai, magar pehle se committed match batches delete/undo nahin hote. Isliye consumer ko failed job ka matlab “koi result nahin likha” nahin samajhna chahiye—partial output reh sakta hai.

## 5. Instrumentation

Matching service per batch jobs, skill aggregation, scoring aur write ke elapsed milliseconds log karti hai. Har batch baad `process.memoryUsage()` se RSS aur heap usage log hota hai. End par profile fetch, job-range fetch, batch count aur total time report hote hain. Yeh observability logs hain, performance SLA/limit nahin.

## 6. Implementation status

| Status | Behavior |
|---|---|
| **Implemented** | Fixed 250-job batches; keyset cursor by ID; start-of-run max-ID bound; batch-wise skill aggregation; per-batch transaction; bulk upsert; unchanged-row no-op guard; stage timings and memory logs. |
| **Not implemented** | One transaction for the whole user run; automatic resume from failed cursor; consistent database snapshot across all batches; a configurable batch-size setting in this path. |
| **Operational implication** | Mid-run failure can leave completed batches committed; rerunning is safe/idempotent in the sense that same values are not rewritten. |

## 7. What-if scenarios

- **Agar ek batch ki SQL query fail ho?** Current batch rollback, client release, error propagate; matching run fails. Earlier committed batches remain.
- **Agar same values dobara calculate hon?** Unique conflict resolves to the same row, and `IS DISTINCT FROM` false hone par row update skip hota hai.
- **Agar ek field/reason badle?** Tuple distinct ho jata hai, so row updates.
- **Agar skill count query bahut large ho?** IDs sirf current 250-job page ke hote hain; query per job loop se nahin, group aggregation se chalti hai.
- **Agar job generation ke beech add ho?** Captured max ID boundary ke baad ho to current run mein nahin; next run mein aa sakta hai.

## 8. Interview Q&A

**Q: Offset pagination se keyset ka fayda?**  
A: Cursor `id > lastJobId` par aage badhta hai, large offset scan nahin karna padta aur deterministic progress milta hai.

**Q: Kya generation all-or-nothing hai?**  
A: Nahin. Atomic unit ek 250-job batch hai, poora profile run nahin.

**Q: Bulk upsert duplicate writes kaise rokta hai?**  
A: Unique key conflict existing row update karta hai; tuple comparison same values par update hi skip kar deta hai.

**Q: Agar process mid-run crash kare?**  
A: Committed batches database mein rahenge; queue job stale recover/retry ho sakta hai. Recomputed rows upsert hoti hain.
