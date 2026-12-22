# 08 — Resume, Applications aur External Services (Hinglish Learning Guide)

Is guide mein `application` ka matlab Job Radar ke andar user ka job-tracking record hai. Employer ki website par actual apply karna alag action hai.

## Status labels

- **IMPLEMENTED** — source mein route/flow defined hai.
- **PARTIALLY IMPLEMENTED** — kaam ka kuch hissa hai, lekin user/API integration ya behavior limited hai.
- **NOT IMPLEMENTED** — source mein capability maujood nahi; ise working feature assume na karein.

## Mounted paths aur dependency flow

`server.ts` routes ko `app.use("/applications", applicationRoutes)` aur `app.use("/resumes", resumeRoutes)` se mount karta hai. Isliye application router ka `/` actual `/applications` hai aur resume router ka `/resume` actual `/resumes/resume` hai.

```text
Resume client upload -> Multer memory buffer -> Cloudinary raw PDF
                                              -> user_profiles.resume_url
GET /resumes/extract -> own profile resume_url -> Gemini PDF parsing -> JSON response

Application tracker -> applications row -> jobs/company details on list
```

## 1. Application tracker API

**IMPLEMENTED** — list, create, update routes hain; delete route defined hai, lekin source SQL mein duplicate `RETURNING` hai (neeche detail).

### Endpoint reference

| Method + path | Auth | Body / query | Success | Error outcomes |
|---|---:|---|---|---|
| `GET /applications` | Haan | Query mein `userId` documented, par code use nahi karta | 200 `{ "applications": [...] }` | 500 |
| `POST /applications` | Haan | `user_profile_id`, `job_id`; optional `status`, `notes` | 201 `{ message, application }` | 400 missing/invalid status; 403 other user; 404 job; 409 duplicate; 500 |
| `PUT /applications/:id` | Haan | Optional `status`, `notes` | 200 `{ message, application }` | 400 invalid ID/status; 404 not found/not owned; 500 |
| `DELETE /applications/:id` | Haan | ID path | Intended 200 success | 400 invalid ID; SQL defect likely results in 500 |

Allowed statuses: `NEW`, `SAVED`, `APPLIED`, `INTERVIEW`, `REJECTED`, `OFFER`. Input status uppercase-normalize hota hai. Create par default `NEW` hai.

### List: joined data aur ownership

`GET /applications?userId=1` ka comment example hai, lekin handler `req.query.userId` nahi padhta. Actual user ID JWT se li jaati hai:

```sql
FROM applications a
JOIN jobs j ON a.job_id = j.id
JOIN companies c ON j.company_id = c.id
WHERE a.user_profile_id = $1
ORDER BY a.updated_at DESC
```

- Application ke saath job title/location/workplace/application URL aur company name join hota hai.
- `$1` authenticated user ID hai; client ke query-string `userId` ko ignore karke ownership enforce hoti hai.
- Inner joins ka matlab associated job/company row unavailable ho to application row list mein nahi aayegi.

Example:

```http
GET /applications?userId=999
# Send a valid JWT in the Authorization header; token value intentionally omitted.
```

Response phir bhi token ke user ki applications hoti hain:

```json
{
  "applications": [
    {
      "id": 71, "user_profile_id": 12, "job_id": 31,
      "status": "SAVED", "notes": "Remote role",
      "title": "Frontend Engineer", "location": "Bengaluru",
      "company_name": "Acme"
    }
  ]
}
```

### Create: status aur applied timestamp

Example:

```http
POST /applications
# Send a valid JWT in the Authorization header; token value intentionally omitted.
Content-Type: application/json

{"user_profile_id":12,"job_id":31,"status":"applied","notes":"Company portal par apply kiya"}
```

Source ka insert pattern:

```sql
INSERT INTO applications (user_profile_id, job_id, status, notes, applied_at)
VALUES (
  $1, $2, $3::VARCHAR(50), $4,
  CASE WHEN $3::VARCHAR(50) = 'APPLIED' THEN CURRENT_TIMESTAMP ELSE NULL END
)
RETURNING *
```

1. `$1` token-owned profile ID; `$2` job ID; `$3` normalized status; `$4` notes.
2. Status `APPLIED` ho to timestamp set hota hai; doosre statuses par null.
3. `RETURNING *` newly created row deta hai; handler ise `application` key mein rakhta hai.
4. Job row pehle check hoti hai. Repeated user/job insert par PostgreSQL `23505` ko 409 mein map kiya hai (assuming DB uniqueness constraint fires).

`user_profile_id` ko authenticated user ID se compare kiya jata hai; mismatch 403. Body mein profile ID required hai, isliye profile creation/login ID mapping app ke is design mein aligned honi chahiye.

### Update: partial updates

`PUT /applications/71` body:

```json
{"status":"INTERVIEW","notes":"First technical round"}
```

Query ka important pattern:

```sql
SET status = COALESCE($1::VARCHAR(50), status),
    notes = COALESCE($2, notes),
    applied_at = CASE
      WHEN $1::VARCHAR(50) = 'APPLIED' AND applied_at IS NULL
      THEN CURRENT_TIMESTAMP ELSE applied_at
    END,
    updated_at = CURRENT_TIMESTAMP
WHERE id = $3 AND user_profile_id = $4
RETURNING *
```

- Empty/omitted status ko `null` bind karke old status preserve hota hai; invalid non-null status pehle 400.
- Notes omitted/null ho to old notes preserve hoti hain; empty string bhejna value change kar sakta hai.
- `APPLIED` pe `applied_at` pehli baar set hota hai; existing timestamp overwrite nahi hota.
- `WHERE` mein ID ke saath authenticated user ID hai. Doosre user ka application aur nonexistent ID dono empty result dete hain, jo 404 banta hai.
- `updated_at` har successful update par current time hota hai.

### Delete route: source-level defect

Handler query string is waqt yeh hai:

```sql
DELETE FROM applications
WHERE id = $1 AND user_profile_id = $2
RETURNING id
RETURNING id
```

PostgreSQL ek `DELETE` mein duplicate `RETURNING` clause accept nahi karta. Isliye current source ke saath DB query likely error throw karegi aur catch handler `500 { "message": "Failed to delete application" }` dega—successful 200 behavior ko working na samjhein. Yeh document source behavior record karta hai; source code is task ke scope mein modify nahi hua.

### Security / product boundary

- Read/create/update owner scope JWT ID se enforce hota hai; update/delete query ownership condition use karta hai.
- `GET` list query parameter se arbitrary user ID select nahi karta.
- `POST /applications` sirf internal tracking row banata hai; `application_url` par browser navigate/open ya employer ko application submit nahi karta.
- **NOT IMPLEMENTED:** employer ATS/portal par automatic apply/submit flow.
- **PARTIALLY IMPLEMENTED:** application status tracking available hai; delete ka SQL defect fix hone tak remove flow fail ho sakta hai.

## 2. Resume upload

**IMPLEMENTED** — `POST /resumes/resume` bearer auth ke saath.

File requirements:

- Multipart field name: `resume`
- MIME type: exactly `application/pdf`
- Max size: `5 * 1024 * 1024` bytes (5 MiB)
- Multer file ko memory mein rakhta hai; disk staging code nahi.

Example request (curl):

```bash
curl -X POST http://localhost:8000/resumes/resume \
  -H "Authorization: [valid JWT header value omitted]" \
  -F "resume=@resume.pdf;type=application/pdf"
```

Flow:

1. `authenticateToken` identity set karta hai.
2. `uploadResume` Multer `single("resume")` chalata hai; middleware errors 400 return karte hain.
3. Missing file par handler 400 deta hai.
4. PDF buffer Cloudinary stream mein upload hota hai: folder `job-radar/resumes`, `resource_type: "raw"`, user ID + timestamp public ID.
5. `secure_url` token ke user ID wale `user_profiles` row mein save hota hai.
6. Profile row na mile to 404; success par 200.

Success example:

```json
{
  "message": "Resume uploaded successfully",
  "resumeUrl": "https://res.cloudinary.com/<cloud>/raw/upload/..."
}
```

Cloudinary config `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` environment variables se aati hai. Cloudinary HTTP 403 ko route 502 mein map karta hai; doosri upload exceptions 500. Configuration absent/invalid ho to external upload fail ho sakta hai.

**Limitations:** file filter declared MIME type check karta hai, file bytes ke actual PDF signature ka check nahi dikhaya gaya. Buffer in-memory hai, so server memory and request-size limits matter. Profile update Cloudinary upload ke baad hota hai—profile missing ho to upload already ho chuka ho sakta hai, lekin URL DB mein attach nahi hoga. Code old Cloudinary file deletion nahi dikhata. URL response/database mein store hota hai; URL privacy/access policy Cloudinary settings par depend karti hai, API JWT akela URL ko protect nahi karta.

## 3. Resume extraction (Gemini)

**IMPLEMENTED** — `GET /resumes/extract` body/file nahi leta. Current authenticated user ka stored `resume_url` read karke Gemini ko PDF URL deta hai.

Flow aur response cases:

| Condition | Status / outcome |
|---|---|
| No/invalid bearer token | middleware 401 |
| User profile missing | 404 `User profile not found` |
| Profile mein resume URL nahi | 404 `No resume uploaded` |
| Success | 200 `{ message, data }` |
| Gemini/parse/service error | 500 `{ message, error }` |

Example:

```http
GET /resumes/extract
# Send a valid JWT in the Authorization header; token value intentionally omitted.
```

Example success response shape (values illustrative):

```json
{
  "message": "Resume extracted successfully",
  "data": {
    "personal": { "name": "Asha", "email": "asha@example.com", "phone": null, "location": "Pune" },
    "education": { "degree": "B.Tech", "field": "Computer Science", "college": null, "graduation_year": 2023 },
    "experience": { "total_years": 2, "items": [] },
    "skills": ["TypeScript", "React.js"],
    "preferred_roles": ["Frontend Engineer"]
  }
}
```

Gemini service `GEMINI_API_KEY` se client configure karta hai. Prompt + response schema structured JSON fields enforce karne ke liye hain: personal, education, experience, skills, preferred_roles. Service empty text ko error maanta hai aur returned text ko `JSON.parse` karta hai. `resume_url` ko `createPartFromUri(..., "application/pdf")` ke through model input diya jata hai.

Retry helper sirf status `503` par retry karta hai: maximum `maxRetries=3` ke saath initial call plus up to 3 retries; delays 1s, 2s, 4s hain. Doosre errors direct throw hote hain.

**Important boundary:** extraction response mein aata hai, par route extracted values ko `user_profiles` ya `user_profile_skills` mein save nahi karta. **NOT IMPLEMENTED:** parsed resume ko automatic profile/skills update karna. Model output ko user-confirmed fact samajhne ke bajay verify karna chahiye—prompt no-inference kehta hai, par external model response intrinsically validate/grounded database fact nahi.

## 4. Email / Resend integration

**PARTIALLY IMPLEMENTED** — `services/emailService.ts` mein `sendEmail(to, subject, html)` Resend SDK call hai; `RESEND_API_KEY` required hai. Sender source mein fixed `Job Radar <onboarding@resend.dev>` hai. SDK result error ho to function log karke throw karta hai.

Direct email-send route nahi mila. Email `scheduler/jobScheduler.ts` ke daily matching flow se invoke hota hai:

1. Users ke liye matches generate/retrieve hote hain.
2. `is_new` matches ka email banaya jata hai; HTML mein company/job/location/score aur job ka `application_url` link hota hai.
3. Email send successful ho tabhi `markJobsAsEmailed(...)` call hota hai; failure log hota hai aur match email-sent mark nahi hota.

Isliye Resend code aur scheduled email path implemented hain, lekin arbitrary email send karne ka public API nahi. Resend credentials, sender/domain configuration, scheduler run aur network availability external prerequisites hain.

**NOT IMPLEMENTED:** user-facing email preference/unsubscribe management ya resume upload/extraction ke turant baad email route.

## Interview practice

### Basic

1. **Multipart upload kya hai?** — Form-data request mein file part bhejna; yahan key `resume` hai.
2. **`applied_at` kab set hota hai?** — Application create ke waqt status `APPLIED` ho to; update mein status `APPLIED` hone par timestamp abhi null ho to.
3. **`GET /applications?userId=...` kis user ka data laata hai?** — Token ke user ka; handler query parameter ignore karta hai.

### Intermediate

1. **Resume extraction JSON kaise shape hota hai?** — Gemini request JSON MIME type/schema ke saath; returned text `JSON.parse` hota hai.
2. **Resume mein 6 MiB file bheji to?** — 5 MiB Multer limit exceed hone par upload middleware 400 return karta hai.
3. **Application status invalid ho to?** — Uppercase-normalized status allowed list mein nahi ho to 400; valid statuses `NEW`, `SAVED`, `APPLIED`, `INTERVIEW`, `REJECTED`, `OFFER`.

### Advanced

1. **Cloudinary upload ke baad DB update kyun important hai?** — File storage aur profile URL persistence do alag operations hain; DB failure ke baad orphaned Cloudinary asset possible hai.
2. **`COALESCE(notes, old_notes)` se note clear kaise hoga?** — Null/omitted ko preserve maana jata hai, isliye clear nahi; explicit empty string route accept kar sakta hai.
3. **Email failure par job dobara email ho sakti hai?** — Scheduler `markJobsAsEmailed` sirf successful send ke baad chalata hai; failure par match new hi reh sakta hai.

### Scenario

1. **Upload 200 aaya, extraction 500?** — Upload aur extraction separate requests/services hain. Stored URL/profile check karein, `GEMINI_API_KEY`, Gemini availability, parse/service error logs inspect karein.
2. **User doosre profile ka application update kare?** — Update SQL dono `id` aur authenticated `user_profile_id` filter karta hai; row nahi milne par 404.
3. **Delete application request 500 kyun?** — Current query mein do `RETURNING id` clauses hain; PostgreSQL syntax error likely hai. Yeh code-level behavior document kiya gaya hai, expected successful delete nahi.
