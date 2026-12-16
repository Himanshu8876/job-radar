# 03 — Authentication aur APIs (Hinglish Learning Guide)

Yeh guide backend ke **actual Express routes** ko source ke hisaab se samjhati hai. Examples local server `http://localhost:8000` ke liye hain; database ke IDs/values sample hain.

## Status labels ka matlab

- **IMPLEMENTED** — route/flow source mein maujood hai.
- **PARTIALLY IMPLEMENTED** — basic flow hai, lekin limitation ya incomplete behavior bhi hai.
- **NOT IMPLEMENTED** — source mein yeh capability maujood nahi; ise existing behavior na samjhein.

## Server route mounting

`server.ts` mein `express.json()` ke baad routers mount hote hain:

| Router mount | Source route ka example | Actual path |
|---|---|---|
| `app.use("/", authRoutes)` | `POST /auth/signup` | `/auth/signup` |
| `app.use("/profiles", profileRoutes)` | `GET /:id` | `/profiles/:id` |
| `app.use("/", skillRoutes)` | `GET /skills` | `/skills` |
| `app.use("/", skillRoutes)` | `POST /profiles/:id/skills` | `/profiles/:id/skills` |
| `app.use("/jobs", jobRoutes)` | `GET /` | `/jobs` |

`GET /profiles/:userId/matches` aur `POST/GET /profiles/:userId/generate-matches...` bhi seedhe `server.ts` mein define hain. Server port `PORT` environment variable ya default `8000` use karta hai.

## 1. Authentication — signup, login, current user

### JWT request flow

**IMPLEMENTED** — `POST /auth/signup`, `POST /auth/login`, `GET /auth/me`.

1. Signup email/password validate karta hai, email trim + lowercase hota hai, password bcrypt se hash hota hai aur user row insert hoti hai.
2. Login normalized email se user dhoondhta hai, bcrypt se password compare karta hai, phir 7 din ke liye signed JWT deta hai.
3. Protected endpoint par standard Authorization header mein JWT bhejein. `authenticateToken` signature/expiry verify karke `req.user = { userId, email }` set karta hai.
4. `/auth/me` JWT ke `userId` se user record fetch karta hai.

Middleware ka verified core excerpt:

```ts
const authHeader = req.headers.authorization;
if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Authentication token required" });
}
const token = authHeader.split(" ")[1];
const decoded = jwt.verify(token, jwtSecret) as { userId: number | string; email: string };
req.user = { userId: Number(decoded.userId), email: decoded.email };
next();
```

- Expected token scheme prefix na ho to 401.
- `JWT_SECRET` missing ho to 500 configuration error.
- Invalid/expired JWT par catch block 401 deta hai.
- `next()` tabhi chalta hai jab token verify ho gaya.

Signup ka important SQL:

```sql
SELECT id FROM users WHERE email = $1
INSERT INTO users (email, password_hash)
VALUES ($1, $2)
RETURNING id, email, created_at
```

`$1`/`$2` parameterized values hain: email/password hash query ke saath alag bind hote hain. Pehli query duplicate check karti hai; doosri user banati hai aur response ke liye sirf selected columns return karti hai. Raw password insert/return nahi hota.

| Method + path | Body / header | Success | Important failures |
|---|---|---|---|
| `POST /auth/signup` | JSON `{ "email": "A@EXAMPLE.COM", "password": "secret1" }` | 201 `{ message, user: { id, email, created_at } }` | 400 required/length; 409 email exists; 500 |
| `POST /auth/login` | JSON `{ "email": "a@example.com", "password": "secret1" }` | 200 `{ message, user: { id, email }, token }` | 400 required; 401 same generic invalid-credentials message; 500 |
| `GET /auth/me` | JWT required | 200 `{ "user": { "id", "email", "created_at" } }` | 401 token/user missing; 404 user missing; 500 |

Signup password minimum 6 characters hai. `bcrypt.hash(password, 10)` mein `10` cost factor hai. Login mein account-not-found aur wrong-password dono `401 Invalid email or password` return karte hain.

Example:

```http
POST /auth/login
Content-Type: application/json

{"email":"a@example.com","password":"secret1"}
```

```json
{
  "message": "Login successful",
  "user": { "id": 12, "email": "a@example.com" },
  "token": "<signed-jwt>"
}
```

Protected call:

```http
GET /auth/me
# Send a valid JWT in the Authorization header; token value intentionally omitted.
```

### Auth/security boundaries

- **PARTIALLY IMPLEMENTED** — password hashing, token verification, expiry, and generic login failure are present; signup/login rate-limiting, account verification, refresh-token/logout/revocation, and password reset are not shown in these routes.
- JWT claims mein user ID/email hain; middleware user ko har request par DB se reload nahi karta. `/auth/me` alag se DB query karta hai.
- `JWT_SECRET` ko deployment secret ke roop mein configure karein. Source config missing hone par 500 return karta hai.
- CORS `server.ts` mein broad `cors()` hai; is code se origin allow-list nazar nahi aati.

## 2. Profile API

### Routes

| Method + path | Auth? | Request | Success | Notes |
|---|---:|---|---|---|
| `GET /profiles` | Nahi | — | 200 profile array | Public; profile details, email, resume URL aur skills include ho sakte hain. |
| `GET /profiles/:id` | Haan | ID path | 200 profile + skills | Sirf `:id === token userId`. |
| `POST /profiles` | Haan | `name`, `email`, optional profile fields | 201 `{ message, profile }` | Email token ke email se match hona chahiye. |
| `PUT /profiles/:id` | Haan | Optional profile fields | 200 `{ message, profile }` | Owner-only; omitted/null fields preserve hote hain. |

`user_profiles.id` ko routes authenticated `users.id` ke barabar maante hain. Profile create query isi ID ko explicitly insert karti hai (`OVERRIDING SYSTEM VALUE`).

Profile read ka SQL pattern:

```sql
FROM user_profiles up
LEFT JOIN user_profile_skills ups ON up.id = ups.user_profile_id
LEFT JOIN skills s ON ups.skill_id = s.id
WHERE up.id = $1
ORDER BY s.id
```

- `up` profile table, `ups` join table, `s` skill catalog ka alias hai.
- `LEFT JOIN` ki wajah se skills na hone par bhi profile row milti hai.
- `$1` profile ID bind parameter hai.
- Ek profile ke multiple skills se multiple result rows aati hain; handler un rows ko ek `skills: [...]` array mein fold karta hai.

`PUT` mein `COALESCE($1, name)` jaise assignments ka matlab: input null/omitted ho to purana value rakho; warna diya hua value set karo. Isliye is pattern se nullable field clear nahi hoti. Email conflict ki SQL branch duplicate email par existing email ko retain karti hai; route is condition ko alag conflict response nahi banati.

Profile create example:

```http
POST /profiles
# Send a valid JWT in the Authorization header; token value intentionally omitted.
Content-Type: application/json

{"name":"Asha","email":"asha@example.com","degree":"B.Tech","experience_years":1.5,"preferred_locations":"Bengaluru"}
```

Success response ka shape:

```json
{
  "message": "Profile created successfully",
  "profile": { "id": 12, "name": "Asha", "email": "asha@example.com" }
}
```

Database defaults/other columns ke exact values environment par depend karte hain; sample mein sirf response ka shape dikhaya hai.

**Security limitation:** `GET /profiles` unauthenticated hai aur PII/resume URL return karta hai; `GET /profiles/:id` owner-check karta hai, lekin list route nahi. Resume URL ko public listing se expose karne ka access-control behavior source mein nahi dikhaya gaya.

## 3. Skills API

Skills router root par mounted hai.

| Method + path | Auth? | Request | Success | Main errors |
|---|---:|---|---|---|
| `GET /skills` | Nahi | — | 200 skill array | 500 |
| `POST /profiles/:id/skills` | Haan | `{ "skill_id": 5 }` | 201 `{ message, skill }` | 400 invalid IDs; 401; 403 other profile; 404 profile/skill; 409 duplicate; 500 |
| `DELETE /profiles/:id/skills/:skillId` | Haan | Path IDs | 200 `{ message }` | 400; 401; 403; 404 not attached; 500 |

Add flow pehle profile aur skill existence check karta hai, phir join table mein association insert karta hai:

```sql
INSERT INTO user_profile_skills (user_profile_id, skill_id)
VALUES ($1, $2)
```

Delete flow association-specific hai:

```sql
DELETE FROM user_profile_skills
WHERE user_profile_id = $1 AND skill_id = $2
RETURNING skill_id
```

No returned row ka matlab requested skill is profile par attached nahi tha, isliye 404. Dono write routes mein path profile ID ko JWT user ID ke saath compare karke ownership enforce hoti hai. Duplicate insert PostgreSQL error `23505` ko 409 mein map kiya gaya hai.

## 4. Jobs search/detail aur matching

### Job routes

| Method + path | Auth? | Behavior |
|---|---:|---|
| `GET /jobs` | Haan | Search/filter/pagination; active jobs aur user ke already-applied jobs exclude hote hain. |
| `GET /jobs/:id` | Nahi | Ek active job; 400 invalid ID, 404 missing/closed, 200 job. |
| `POST /jobs` | Nahi | Manual/testing insert; 201 inserted row, 500 failure. |
| `GET /jobs/matches/:userId` | Haan | Sirf logged-in user ke matches; mismatch 403. |

`GET /jobs` query params: `search`, `location`, `company`, `workplace`, `employmentType`, `experienceMax`, `country`, `scope` (`india`/`international`), `page`, `limit`, `sort`.

Example:

```http
GET /jobs?search=react&location=Bengaluru&experienceMax=2&page=1&limit=20&sort=latest
# Send a valid JWT in the Authorization header; token value intentionally omitted.
```

Response shape:

```json
{
  "jobs": [{ "id": 31, "title": "Frontend Engineer", "company_name": "Acme", "location": "Bengaluru" }],
  "pagination": {
    "page": 1, "limit": 20, "total": 1, "totalPages": 1,
    "hasNextPage": false, "hasPreviousPage": false
  }
}
```

Search SQL ka verified pattern:

```sql
conditions = ["j.closed_at IS NULL"]
NOT EXISTS (
  SELECT 1 FROM applications a
  WHERE a.job_id = j.id AND a.user_profile_id = $1
)
...
LIMIT $n OFFSET $n_plus_1
```

1. Default predicate closed jobs hataata hai.
2. Authenticated profile ID ke liye `NOT EXISTS` un jobs ko hataata hai jinke liye user ki application row already hai.
3. Search terms parameterized `ILIKE` conditions mein title/description/company par search hote hain; location/company/workplace/employment type/country filters bhi optional hain.
4. `scope=india` / `international` country/location text se filter karta hai.
5. Count query se `total` nikalta hai; doosri query selected job fields + ordering + pagination laati hai.

`page` kam-se-kam 1 aur `limit` 1–100 ke beech clamp hote hain (default 1/20). `sort`: `latest` (default), `oldest`, `updated`, `title`. `experienceMax` non-number ho to route 400 deta hai. Experience filter tabhi include hota hai jab job ka `experience_min` non-null ho aur min/max requested maximum ke andar hon.

`GET /jobs/:id` public hai aur `closed_at IS NULL` lagata hai. `POST /jobs` comment ke mutabik manual/testing route hai, par production code mein auth middleware nahi aur body validation nahi; ise trusted admin API na samjhein.

### Matches read aur generate

**IMPLEMENTED** — match list ke do owner-checked paths:

- `GET /jobs/matches/:userId`
- `GET /profiles/:userId/matches`

Dono mismatch par 403 dete hain. `getMatchesForUser` response `{ jobs, newJobs }` hota hai. Matching SQL active jobs filter karta hai, `role_score > 0`, `seniority_score >= 80`, `location_score > 0`, profile experience ke against `experience_min` aur existing applications ko check karta hai; matches score descending order mein aate hain. `is_new` `email_sent_at IS NULL` se derive hota hai. Yeh filters stored scoring ke baad additional eligibility conditions hain—sirf ek raw skill match ko final match na samjhein.

Match generation background job:

| Method + path | Auth | Outcome |
|---|---:|---|
| `POST /profiles/:userId/generate-matches` | Haan, own user only | Incomplete profile par 422 `PROFILE_INCOMPLETE`; otherwise 202 with job ID/status. |
| `GET /profiles/:userId/generate-matches/:jobId` | Haan, own user only | Job status; invalid IDs 400, not found 404. |

POST route profile fields validate karta hai, active generation job create/reuse karta hai, 202 response ke baad `setImmediate` se worker processing start karta hai. Isliye 202 ka matlab request queued/accepted hai, matching complete nahi. Status polling mein `queued`/`running`/`completed`/`failed` jaise stored status field ko response mein dekhein; completion time/error fields bhi return hote hain.

**NOT IMPLEMENTED:** match generation POST se synchronous final match list response nahi milti; client ko status poll karna hota hai. Is guide mein source mein maujood routes ke bahar koi external employer-application automation assume nahi ki gayi hai.

## Interview practice

### Basic

1. **JWT kya hai?** — Signed token; is backend mein login user ID/email claims issue karta hai aur middleware signature/expiry verify karta hai.
2. **401 vs 403?** — 401 authentication missing/invalid; 403 authenticated user ko resource access ki permission nahi.
3. **Parameterized SQL ka fayda?** — Values placeholders se bind hoti hain; user input SQL syntax ke roop mein concatenate nahi hota.

### Intermediate

1. **Signup par raw password kyun return/store nahi hota?** — Bcrypt hash store hota hai; response mein id/email/created_at hi return hote hain.
2. **Profile skills ke liye LEFT JOIN kyun?** — Skills na hone par bhi profile return karni hai; multiple join rows ko handler array mein combine karta hai.
3. **Pagination response mein count query kyun?** — `total`, `totalPages`, aur next/previous-page hints calculate karne ke liye.

### Advanced

1. **`COALESCE`-based update ka trade-off?** — Optional fields update karna aasaan; SQL NULL se field clear karna mushkil/namumkin in this handler.
2. **JWT verify hone ke baad user DB mein delete hua ho to kya?** — Middleware token claims par trust karke `next()` karega; `/auth/me` alag se 404 de sakta hai. Middleware mein user-existence lookup nahi hai.
3. **Dynamic filters mein injection risk kaise kam hai?** — Filter values `$n` parameters hain. Sort ke liye raw string nahi, fixed `switch` se known `ORDER BY` expressions select hote hain.

### Scenario

1. **User `GET /profiles/99` se kisi aur ka profile maange?** — Valid JWT ke baad ID mismatch check 403 deta hai.
2. **`GET /jobs?limit=500`?** — Service limit ko 100 clamp karti hai; response pagination mein effective limit 100 hota hai.
3. **Resume URL/profile data ka privacy concern?** — Public `GET /profiles` auth ke bina sensitive columns include karta hai; route-level exposure ko security issue samjhein, production access policy review zaroori hai.
