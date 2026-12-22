# 02 — PostgreSQL aur SQL Deep Dive

## 1. Pehle simple picture

**Simple Hinglish:** Database project ki permanent notebook hai. User, jobs, skills, matches aur applications alag tables mein store hote hain. Tables ke beech IDs se relation hota hai. PostgreSQL constraints galat/duplicate links ko reject karte hain.

**Technical meaning:** PostgreSQL relational database hai. Rows records hain, columns fields. Primary key row ko uniquely identify karti hai; foreign key doosri table ke valid record se relation enforce karti hai; indexes common lookup ko fast kar sakte hain.

## 2. Database kahan configure hai?

`backend/src/config/db.ts`:

```ts
dotenv.config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes("localhost")
    || process.env.DATABASE_URL?.includes("127.0.0.1")
    ? false
    : { rejectUnauthorized: false },
});
```

- `dotenv.config()` local `.env` se values process environment mein load karta hai.
- `DATABASE_URL` host, database aur login info deta hai. Secret value code/log mein print mat karo.
- `new Pool(...)` reusable connections ka pool banata hai; har query par naya connection manually open/close nahi hota.
- Local URL ke liye SSL off hai; remote URL ke liye TLS on hai.
- **PARTIALLY IMPLEMENTED / security note:** Remote option `rejectUnauthorized: false` certificate verify nahi karta. Production mein provider ke trusted certificate ke saath verification enable karna better hai.
- Pool size/timeouts explicitly configure nahi kiye gaye; `pg` defaults use hote hain.

**Analogy:** Pool ek bank mein multiple service counters jaisa hai. Request ko free counter milta hai; uske baad woh counter agli request ke liye reuse hota hai.

## 3. Main tables aur relation

| Table | Simple meaning | Important links/fields |
|---|---|---|
| `users` | Login account | `id`, unique `email`, `password_hash` |
| `user_profiles` | Candidate ka job-search profile | Same `id` convention user se, degree, experience, preferences |
| `skills` | Canonical skill dictionary | Unique `name`, aliases, category |
| `user_profile_skills` | User-profile ↔ skill mapping | Composite primary key `(user_profile_id, skill_id)` |
| `companies` | Job source/company configuration | ATS type, identifier, active flag |
| `jobs` | Normalized posting | Company, source ID, title, description, active/closed fields |
| `job_skills` | Job ↔ detected skills mapping | Composite primary key `(job_id, skill_id)`, skill type |
| `job_matches` | Candidate-job score | Unique `(job_id, user_profile_id)` plus component scores |
| `applications` | User's application tracker | Unique `(job_id, user_profile_id)`, status, notes |
| `match_generation_jobs` | Durable background queue | Profile, state, timestamps, worker token |
| `signup_otps` | OTP-shaped schema artifact | Present in schema dump, but current signup route does not use it |

```text
users.id ↔ user_profiles.id (application convention; schema dump shows no user-profile foreign key)
user_profiles many ── many skills      (user_profile_skills)
companies 1 ── many jobs
jobs many ── many skills                (job_skills)
user_profiles many ── many jobs         (job_matches)
user_profiles many ── many applications ── one job
user_profiles 1 ── many queue history rows (at most one active)
```

Current code often assumes `user_profiles.id === users.id`; profile routes and matching use this convention. The schema dump does not show a foreign-key constraint from `user_profiles.id` to `users.id`, so the equality is an application convention rather than a database-enforced relationship. It is not a general rule of SQL.

## 4. Keys, constraints, indexes — simple then technical

### Primary key

**Simple:** Har row ka unique roll number.  
**Technical:** `PRIMARY KEY` unique + not-null identifier; PostgreSQL automatically backs it with an index.

Examples: `users.id`, `jobs.id`, `match_generation_jobs.id`. Mapping tables use a combined key to prevent duplicate relation rows.

### Foreign key

**Simple:** Kisi record ka reference doosri table mein real hona chahiye.  
**Technical:** `FOREIGN KEY` enforces referential integrity.

Schema examples:
- `jobs.company_id → companies.id`
- `job_matches.job_id → jobs.id`
- `job_matches.user_profile_id → user_profiles.id`
- `match_generation_jobs.user_profile_id → user_profiles.id`

Several dependent tables specify `ON DELETE CASCADE`. Example: profile delete hone par uske matches/applications/queue rows delete ho sakte hain. `jobs.company_id` foreign key does not specify cascade, so company deletion is not automatically equivalent to deleting all its jobs.

### Unique constraint

**Simple:** Same identity wali row do baar mat aane do.  
**Technical:** PostgreSQL conflicting insert/update ko reject ya `ON CONFLICT` branch par route karta hai.

| Constraint | Duplicate kis cheez ko rokti hai? |
|---|---|
| `users_email_key` | Same email ke multiple login accounts |
| `unique_source_job (source, source_job_id)` | Same ATS posting ka duplicate |
| `unique_job_profile_match (job_id, user_profile_id)` | Same profile-job match duplicate |
| `unique_job_profile_application (job_id, user_profile_id)` | Same job par same profile ki duplicate application |
| `user_profile_skills_pkey (user_profile_id, skill_id)` | Same skill ko profile mein twice add karna |

### Index

**Simple:** Book ke index jaisa—record tak jaldi pahunchne mein help.  
**Technical:** Index lookup/sort ko accelerate kar sakta hai, lekin writes aur storage ka cost hai. Query planner decide karta hai use karna hai ya nahi.

Current schema dump mein jobs company/source/last-seen indexes aur queue ke partial indexes hain. Har column par index banana automatically good nahi hota.

### Partial unique index

Queue mein `user_profile_id` par unique index sirf `status IN ('queued','running')` rows ko cover karta hai. Isliye historical `completed`/`failed` jobs reh sakte hain, lekin profile par do active rows nahi.

**Agar index na ho:** Do concurrent requests dono “active job nahi hai” dekh kar alag jobs bana sakte hain. Application check ke baad bhi race hoti hai; DB constraint last line of defense hai.

## 5. SQL parameters: `$1`, `$2` kyon?

Example pattern:

```ts
await pool.query(
  "SELECT id FROM users WHERE email = $1",
  [normalizedEmail]
);
```

- `$1` first parameter placeholder hai.
- Array ka first item `normalizedEmail` hai.
- PostgreSQL value ko data ki tarah treat karta hai, SQL code ki tarah nahi.

**SQL injection se protection:** Unsafe string concat mein attacker input SQL ka hissa ban sakta hai. Bound parameter se SQL structure alag aur input value alag rehti hai.

**Important:** Table/column names ko `$1` jaise parameters se bind nahi kar sakte. Dynamic sort column allow karna ho to approved allowlist use karo; raw user string ko SQL identifier ke roop mein concatenate mat karo.

## 6. Actual SQL example: company registry upsert

Actual query `backend/src/scripts/syncCompanies.ts` mein CSV registry ko PostgreSQL ke `companies` table se sync karti hai:

```sql
INSERT INTO companies (
  name, website, careers_url, ats_type, ats_identifier, is_active
)
VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (name)
DO UPDATE SET
  website = EXCLUDED.website,
  careers_url = EXCLUDED.careers_url,
  ats_type = EXCLUDED.ats_type,
  ats_identifier = EXCLUDED.ats_identifier,
  is_active = EXCLUDED.is_active,
  updated_at = CURRENT_TIMESTAMP;
```

### Line-by-line

- **`INSERT INTO companies (...)`** — `companies` table mein nayi company record add karne ki koshish.
- **Column list** — Har value ka target clear hai; order matters.
- **`VALUES ($1 ... $6)`** — Values code alag array mein pass karta hai; company name, website, careers URL, ATS type, ATS ID, active flag.
- **`ON CONFLICT (name)`** — `name` unique constraint conflict kare, to duplicate insert error dene ke bajaye update branch chale.
- **`EXCLUDED.website`** — `EXCLUDED` woh proposed row hai jo insert hoti, lekin conflict hua. Naya input value use karke existing row update hoti hai.
- **`updated_at = CURRENT_TIMESTAMP`** — Sync time save hota hai.
- **Semicolon** — SQL statement ka end.

**Sample input:** `("Microsoft", null, null, "workday", "microsoft", true)`.

**Expected behavior:** Company absent ho to insert; pehle se same name ho to ATS metadata/active flag update. Isse registry script repeat karna idempotent-ish hota hai (same input se duplicate companies nahi banti).

**Without `ON CONFLICT`:** Rerun par unique-name error milta aur sync ruk sakta tha.  
**Without unique name constraint:** conflict branch activate hi nahi hota, duplicates ban sakti hain.

`RETURNING` ka use kuch service queries mein inserted/updated row IDs paane ke liye hota hai. SQL ke `RETURNING` se separate read query ki zaroorat bach sakti hai.

## 7. Transactions: all-or-nothing group

**Simple:** Restaurant order mein main course fail ho to bill commit na ho—related steps saath succeed/fail hon.  
**Technical:** `BEGIN` transaction start, `COMMIT` changes persist, `ROLLBACK` current transaction ke changes undo.

Job bulk save/match batch mein transaction ka purpose:
1. Main rows write.
2. Linked rows (skills/matches) write.
3. Sab succeed → `COMMIT`.
4. Koi write error → `ROLLBACK`.

**Agar transaction na ho:** Main job row save ho sakti hai, lekin skill relation fail; data inconsistent/half-written reh sakta hai.

Transactions ko chhota rakhna important hai. Huge transaction locks ko zyada der hold kar sakti hai; isi liye batch processing useful hai.

## 8. JOIN, LEFT JOIN, GROUP BY aur aggregates

- **`JOIN` / `INNER JOIN`:** Dono taraf matching key ho to row return. Example job ke saath company name.
- **`LEFT JOIN`:** Left/main row ko preserve karta hai; right side match na ho to uske columns `NULL`. Example skill match count karte waqt user ke paas skill na ho, phir bhi job skill count honi chahiye.
- **`GROUP BY`:** Same key wali rows ko groups mein combine karta hai, jaise per-job skill counts.
- **`COUNT(...)`:** Rows/value count; score calculation mein required/nice skill total/matches.
- **`SUM(...)`:** Numeric values add karta hai. Current core flows mein count zyada prominent hai; har theoretical aggregate ko implementation feature mat samjho.
- **`HAVING`:** Group banne ke baad group-level condition. `WHERE` row-level filter hai; `HAVING` aggregate/group-level filter. Use sirf jab actual grouped result ko filter karna ho.

In terms ke project-specific query examples matching chapter mein line-by-line hain; yahan inka shared meaning diya hai.

## 9. Schema aur migrations ko kaise samjhein?

- `backend/job_radar_schema.sql` PostgreSQL schema/data dump artifact hai.
- `backend/migrations/20261001_create_match_generation_jobs.sql` queue table/index create karta hai.
- `backend/migrations/20261009_add_match_generation_worker_token.sql` baad mein `worker_token` add karta hai.
- Current backend `package.json` mein migration run karne ka script/tool configured nahi hai.

**Isliye:** Naya environment banate waqt sirf app start karna enough nahi—expected schema/migrations apply hue hain, yeh verify karna hota hai. Live DB ka schema dump aur migration history differ kar sakte hain; exact production state database se check karo.

## 10. Interview Q&A

**Q: Database constraints kyon, app code check kyon nahi?**  
“App check user ko clean message deta hai, lekin concurrent requests mein race possible hai. Unique constraint DB ke andar final guarantee deta hai.”

**Q: Index free performance improvement hai?**  
“Nahi. Read fast ho sakti hai, lekin insert/update/delete ko index maintain karna padta hai aur storage chahiye. Index query pattern dekh kar add karna chahiye.”

**Q: Transaction ka rollback kya karta hai?**  
“Current transaction ke uncommitted changes undo karta hai. Jo pehle commit ho chuka woh rollback nahi hota.”

**Scenario: Job insert hua but skills insert fail?**  
“Agar dono same transaction mein hain to rollback se dono changes undo honge. Agar alag transactions/queries bina transaction kiye to partial data reh sakta hai.”

**Status recap**

- **IMPLEMENTED:** Shared `pg.Pool`, parameterized SQL in core paths, relational foreign keys and uniqueness constraints in schema, job/match write transactions.
- **PARTIALLY IMPLEMENTED:** Index coverage is selective; schema and migrations are present but no backend migration runner is configured.
- **NEXT STEP:** Explicit pool limits/timeouts, migration automation/status checks, remote certificate verification, repeatable integration tests.
