# 01 — Backend Architecture: Request Kahan Se Aata Hai Aur Kahan Jata Hai?

## 1. Simple picture

**Simple Hinglish:** Frontend user ka request bhejta hai. Express us request ko sahi route tak pahunchata hai. Route basic checks karta hai, service business kaam karti hai, PostgreSQL data read/write karta hai, aur Express JSON response frontend ko bhejta hai.

**Technical meaning:** Express ek HTTP server/framework hai. Route method + URL ko handler se map karta hai. Middleware request/response ke beech common behavior chalata hai. Services domain logic execute karti hain. `pg.Pool` PostgreSQL connections reuse karta hai.

```text
Browser / React
    ↓ HTTP request
Express app (src/server.ts)
    ↓ route + optional authentication middleware
Route handler (src/routes/* or server.ts)
    ↓ service call
Service (src/services/*)
    ↓ parameterized SQL
PostgreSQL through pg Pool (src/config/db.ts)
    ↓ rows/result
Route creates HTTP status + JSON
    ↓ HTTP response
React updates page
```

## 2. Important words

| Term | Simple Hinglish | Technical meaning |
|---|---|---|
| Request | Browser ka sawal/kaam | HTTP method, URL, headers, query, body |
| Route | Request ka address | Express handler jo method+path match karta hai |
| Middleware | Beech ka checking gate | Request handler se pehle/around chalne wala function |
| Service | Business kaam karne wala hissa | Reusable domain logic, ideally HTTP se independent |
| Pool | Shared DB connections ka group | `pg.Pool` connection acquisition/reuse manage karta hai |
| Response | Server ka jawab | HTTP status, headers aur body |
| Status code | Jawab ka short signal | `200`, `401`, `404`, `202`, `500` jaise HTTP codes |

## 3. Job Radar ke folders ka map

| Path | Role |
|---|---|
| `backend/src/server.ts` | Express setup, middleware, routes mount, worker/scheduler startup, kuch top-level route handlers |
| `backend/src/routes/` | Auth, profile, jobs, applications, skills, company aur resume endpoints |
| `backend/src/middleware/authMiddleware.ts` | Authorization header se token read/verify karke authenticated user request par attach karta hai |
| `backend/src/services/` | SQL-backed business logic: job persistence, skill extraction, matching, queue, email, Gemini |
| `backend/src/collectors/` | Har ATS ka adapter + collector orchestration |
| `backend/src/config/` | PostgreSQL Pool aur Cloudinary config |
| `backend/src/scheduler/` | Daily cron aur collection→matching→email workflow |
| `backend/src/data/` | Company registry/CSV source |
| `backend/src/scripts/` | Company sync, daily-run entry point, validation/test utilities |
| `backend/migrations/` | Queue table aur worker-token ke incremental schema changes |
| `backend/job_radar_schema.sql` | Database schema dump; live environment ka current state hamesha migration status se verify karo |
| `frontend/src/api/client.ts` | Axios client; local token ko request header mein bhejta hai |
| `frontend/src/context/AuthContext.tsx` | Frontend login state ko `/auth/me` se restore karta hai |

**Note:** Backend mein alag `controllers/` folder nahi dikh raha; kai route files request handling ke saath response bhi banati hain aur services ko call karti hain.

## 4. Example: “Generate Matches” ka complete request

```text
User clicks Generate Matches
  → React calls POST /profiles/:userId/generate-matches
  → Axios interceptor adds the JWT Authorization header
  → Express matches the POST route
  → authenticateToken validates token and sets req.user
  → Route validates ID, ownership, and profile completeness
  → Service creates or reuses a queued DB record
  → API returns 202 with job ID
  → Immediate attempt + polling worker may claim queued record
  → Matching service reads profile/jobs/skills in batches
  → Scores are upserted into job_matches
  → Queue row changes to completed (if worker still owns it)
  → React polls status and then requests match results
```

### Har arrow ka meaning

1. **Click → HTTP request:** Browser network request bhejta hai; click khud backend code nahi chalata.
2. **Axios → Authorization header:** `frontend/src/api/client.ts` local token mile to header mein bhejta hai. Token nahi ho to header nahi hota.
3. **Express → route:** `server.ts` app setup karta hai aur route/mount path ke hisaab se handler choose hota hai.
4. **Authentication → `req.user`:** Middleware token verify karke user ID/email set karta hai. Invalid/expired token par request yahin rukti hai.
5. **Validation → ownership:** Route check karta hai ki ID valid hai, signed-in user apne hi profile par action kar raha hai, aur required profile fields/skills maujood hain.
6. **Queue insert/get:** PostgreSQL mein durable row create hota hai. Existing active request ho to usse reuse kiya ja sakta hai.
7. **`202 Accepted`:** API bolti hai “kaam accept hua”; iska matlab matches ready nahi hain.
8. **Worker claim:** Queue row `queued` se `running` hota hai. Database condition/row locking duplicate claim rokta hai.
9. **Matching:** Service har current batch ke open jobs ko profile ke against score karta hai.
10. **Persist:** Per-job/profile score aur component reasons `job_matches` mein save/update hote hain.
11. **Status poll → results:** Frontend terminal status tak poll karta hai; fir results endpoint se filtered matches leta hai.

Exact route payload/status aur implementation details [03_AUTHENTICATION_AND_APIS.md](./03_AUTHENTICATION_AND_APIS.md) aur queue internals [07_BACKGROUND_QUEUE_AND_CONCURRENCY.md](./07_BACKGROUND_QUEUE_AND_CONCURRENCY.md) mein hain.

## 5. Error handling ka basic flow

**Simple:** Agar input galat hai to route 4xx deta hai; DB ya external service fail ho to catch block log karke 5xx deta hai. Background worker mein HTTP caller disconnect hone ke baad bhi failure queue row par record hota hai.

**Current implementation status**

- **IMPLEMENTED:** Kai route/service handlers `try/catch` aur `console.error` use karte hain; known invalid input par `400`, missing resource par `404`, unauthorized par `401/403` return hota hai.
- **PARTIALLY IMPLEMENTED:** Error response format route-to-route alag hai; kuch endpoints caught exception text client ko bhejte hain.
- **NOT IMPLEMENTED:** Central Express error middleware, one consistent validation library/schema, request ID/log correlation, metrics/alerting ka complete system.

Isliye interview mein “global error handling middleware hai” mat bolo jab tak code add na ho. Better answer: “Error handling route-level hai; consistency ke liye central error middleware future improvement hai.”

## 6. Database tak data kaise pahunchta hai?

`backend/src/config/db.ts` `.env` load karke `DATABASE_URL` ke saath ek shared `Pool` banata hai. Services parameterized SQL chala kar values alag parameters mein bhejti hain:

```ts
pool.query(
  "SELECT id FROM users WHERE email = $1",
  [normalizedEmail]
);
```

`$1` SQL mein placeholder hai; `normalizedEmail` value alag bind hoti hai. Isse user input SQL syntax ke roop mein interpret nahi hota. Pool har request ke liye naya TCP/DB connection banana avoid karta hai.

Database relationships, constraints, transactions aur query examples [02_DATABASE_AND_SQL_DEEP_DIVE.md](./02_DATABASE_AND_SQL_DEEP_DIVE.md) mein samjhe gaye hain.

## 7. System start hone par kya hota hai?

`backend/src/server.ts` API process ka entry point hai. Package scripts ke mutabik:

- `npm run dev` → `ts-node-dev` se `src/server.ts` develop mode mein.
- `npm run build` → TypeScript ko `dist/` mein compile.
- `npm start` → `node dist/server.js`.

Server startup par Express middleware/routes setup hote hain, scheduler start hota hai, aur match queue worker start hota hai. Port `PORT` environment se aata hai; unset ho to code 8000 use karta hai.

**Important:** Worker ke paas awaitable stop function hai, lekin current API server OS `SIGTERM`/`SIGINT` par usse call karne ka hook nahi lagata. Full graceful production shutdown abhi follow-up hai. Deployment detail [09_SCHEDULER_EMAIL_AND_DEPLOYMENT.md](./09_SCHEDULER_EMAIL_AND_DEPLOYMENT.md) mein hai.

## 8. Is architecture ka fayda aur limitation

**Fayda:** ATS, matching, API aur email concerns folders/services mein grouped hain; PostgreSQL ke saath data durable hai; route handler se alag service functions ko scripts/scheduler bhi reuse kar sakte hain.

**Limitation:** Architecture fully strict layered nahi hai—some route files direct SQL chalati hain aur kuch operational routes `server.ts` mein hain. Shared validation/error layer aur tests badhane se maintainability improve hogi.

## 9. Interview practice

**Q: Request ke middleware mein kya hota hai?**  
“Middleware request aur route handler ke beech common check karta hai. Is project mein JWT middleware token verify karke `req.user` set karta hai. Protected handler us identity ko ownership check mein use karta hai.”

**Q: Service ko route se separate kyon karte hain?**  
“Route HTTP concern—params, status, response—handle kare; service domain logic kare. Same service scheduler/script se bhi reuse ho sakti hai. Project mein yeh separation kuch modules mein strong hai, kuch routes abhi direct SQL bhi chalati hain.”

**Scenario: Frontend ko `202` mila, kya kaam complete hai?**  
“Nahi. `202` ka matlab request accept hui. Client job ID se status poll karega aur `completed` ke baad results fetch karega.”

## Status recap

- **IMPLEMENTED:** Express + TypeScript server, routes, JWT middleware, services, PostgreSQL Pool, scheduler and worker startup.
- **PARTIALLY IMPLEMENTED:** Consistent layered routing, error format, validation, production shutdown.
- **NOT IMPLEMENTED:** Fully centralized controller/validation/error/observability framework.
